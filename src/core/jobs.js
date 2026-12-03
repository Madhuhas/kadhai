import { request, runService } from './services.js';
import crypto from 'node:crypto';
import { clip } from './util.js';
import { markdownToDocx, stripComments } from './docx.js';
import { escapeCell, tableRows, tableToXlsx } from './xlsx.js';

/**
 * Find jobs, then apply to the ones the person ticks (the Job hunt kit).
 *
 * find() reads job sources and adds what is new to jobs/found.md as a checklist, unticked. apply()
 * applies, through Tsenta, to exactly the lines that are ticked and that the person was shown and
 * agreed to in the dashboard. Neither calls a model: no tokens, and nothing to invent. Kadhai never
 * calls Tsenta's approve-application: a tailored resume waiting for review stays the person's to approve.
 *
 * The file is the state. A line is one job:
 *   - [ ] **Title** - Company | where | source [link](url) `job:tsenta:123`
 * and after applying it gets " -> applied 2026-12-02" (or " -> not applied: why"), so it is never
 * applied to twice. Delete that note to try again.
 */

export const FOUND_FILE = 'jobs/found.md';
const OWNER = 'jobs';
const PER_SOURCE = 15;
const APPLY_MAX = 20;
const KEYWORDS_MAX = 6;

// Resumes and cover letters get a Word file beside them, in a folder the Job hunt kit set up.
const DOC_SOURCE = /(^|\/)(resume|cover-letter)\.md$/i;
// The application tracker gets an Excel copy beside it (applications.xlsx).
const SHEET_SOURCE = /(^|\/)applications\.md$/i;
const WORD_SOURCE = { test: (p) => DOC_SOURCE.test(p) || SHEET_SOURCE.test(p) };
const KIT_MARK = 'resume.html';
const WORD_DELAY_MS = 800; // a burst of saves makes one file
const WORD_MAX = 100;
const TRACKER = 'applications.md';
// What the Jobs window offers in the tracker's Status column (any other text is kept as it is).
const STATUSES = ['to apply', 'applied', 'confirm on Tsenta', 'interview', 'offer', 'rejected', 'no reply'];
// How a job can be applied to: through Tsenta by its id, through Tsenta by its link, or only on its own site.
const howOf = ({ key, url }) => (key.startsWith('tsenta:') ? 'tsenta' : key.startsWith('hn:') || !url ? 'none' : 'link');

// Checked live 2026-11-01 (job-alerts) and 2026-12-02 (HN's whoishiring account via Algolia).
// We Work Remotely has no search: its feed (the newest postings) is filtered on titles.
export const FEEDS = [{ id: 'wwr', label: 'We Work Remotely', url: 'https://weworkremotely.com/remote-jobs.rss' }];
// Searched by the profile's roles. Both free and keyless, from their own docs and checked live 2026-12-03:
// Jobicy (jobicy.com/jobs-rss-feed: credit Jobicy, keep its URL; at most hourly syncs) and Himalayas
// (himalayas.app/docs/remote-jobs-api: credit Himalayas, use applicationLink as it is, call from a server).
// Each job line names its source and links to the listing, which is the credit both ask for.
const JOBICY_API = 'https://jobicy.com/api/jobs';
const HIMALAYAS_SEARCH = 'https://himalayas.app/jobs/api/search';
const SEARCHED = ['Jobicy', 'Himalayas'];
const HN_SEARCH = 'https://hn.algolia.com/api/v1';
const TSENTA_FIND = 'tsenta__get-job-recommendations';
const TSENTA_APPLY = 'tsenta__apply-to-job';
const TSENTA_DESCRIBE = 'tsenta__fetch-job-description';

const HEADER = `# Jobs found

The **jobs** window (in Kadhai's taskbar) shows this list: tick the jobs you want and press **Apply to
selected**. Kadhai shows you the list and applies through Tsenta only after you say yes; each application
uses one of your Tsenta applications. Applied on a company's own site? Press **I applied**. Hacker News
posts say how to apply in the post itself. **Find jobs** adds new postings at the bottom; nothing here is
ever removed for you.

`;

// Local date, as the person reads it ("now" may be a Date or a number of ms).
const today = (now) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const shortId = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 10);
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
// Text from a feed goes into Markdown: no marks that would change the line's meaning.
const oneLine = (s, n) => clip(String(s ?? '').replace(/\s+/g, ' ').replace(/[`|]/g, "'").replace(/[*[\]<>]/g, '').trim(), n);
// HN comment HTML to plain text. "&amp;" is decoded last, so "&amp;lt;" stays the text "&lt;", and no
// angle bracket survives at all: the result is plain text for a Markdown line, never markup.
const withoutTags = (s) => {
  let text = String(s ?? '').replace(/<p>/gi, '\n');
  // Again until none is left: removing one tag cannot leave the pieces of another behind.
  for (let prev = ''; prev !== text; ) {
    prev = text;
    text = text.replace(/<[^<>]*>/g, '');
  }
  return text;
};
const decodeHtml = (s) =>
  withoutTags(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, x) => String.fromCodePoint(parseInt(x, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;|&gt;/g, '')
    .replace(/&amp;/g, '&')
    .replace(/[<>]/g, '');
const safeUrl = (u) => {
  try {
    const url = new URL(String(u ?? ''));
    // Brackets would end the Markdown link and a bar would split a table cell: both percent-encoded.
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href.replace(/[()\s|]/g, encodeURIComponent) : '';
  } catch {
    return '';
  }
};

// How senior a title or a person is. Only the two ends are told apart: "mid" filters nothing.
const SENIOR = /\b(senior|sr\.?|lead|principal|staff|head of|director|vp)\b/i;
const JUNIOR = /\b(junior|jr\.?|associate|intern|internship|entry[- ]level|graduate|grad|trainee|fresher|apprentice)\b/i;
const NOT_A_PLACE = new Set(['open', 'to', 'remote', 'relocation', 'relocate', 'hybrid', 'onsite', 'on-site', 'ok', 'okay', 'only', 'preferred', 'willing', 'is', 'fine', 'also', 'welcome', 'possible', 'friendly']);
const levelOf = (text) => (JUNIOR.test(text) ? 'junior' : SENIOR.test(text) ? 'senior' : '');
const SKILLS_MAX = 40;

/** The first "## ..." section whose heading names `word` ("Skills" finds "## Full Skills Inventory"), without its comments. */
const section = (profile, word) =>
  stripComments(new RegExp(`^##(?!#)[^\\n]*\\b${word}\\b[^\\n]*$([\\s\\S]*?)(?=^##(?!#)|(?![\\s\\S]))`, 'im').exec(String(profile))?.[1] ?? '');

const splitList = (text) => text.split(/[,\n|;]+/).map((k) => k.trim().toLowerCase()).filter((k) => k.length >= 2 && k.length <= 60);

/** The titles of the jobs under "## ... Experience" ("### Software Engineer - Acme (2024)"), without level words. */
const pastTitles = (profile) =>
  [...section(profile, 'Experience').matchAll(/^###\s+(.+)$/gm)]
    .map((m) => m[1].split(/\s+[—–-]\s+|\s+at\s+|\s*[|,(]/)[0])
    .flatMap((t) => t.split('/'))
    .map((t) => t.replace(SENIOR, ' ').replace(JUNIOR, ' ').replace(/\s+/g, ' ').trim())
    .join('\n');

/**
 * Keywords as given ("react, frontend") or, when none, the "## Target roles" lines of profile.md, or
 * when it has none, the titles of the jobs in its experience.
 */
export function keywordsFrom(given, profile = '') {
  let list = splitList(String(given ?? '').trim());
  if (!list.length) list = splitList(section(profile, 'Target roles').replace(/^\s*[-*]\s*/gm, ''));
  if (!list.length) list = splitList(pastTitles(profile));
  return [...new Set(list)].slice(0, KEYWORDS_MAX);
}

/**
 * What a search takes from profile.md, read afresh every time so the search follows the profile:
 * roles (Target roles, else past job titles), skills (the Skills section), places and remote (a
 * "Location:" line), and the level, from the target roles or a "Level:" line. An empty part filters nothing.
 */
export function profileFrom(text = '') {
  const profile = String(text ?? '');
  const skills = section(profile, 'Skills')
    .replace(/^#{3,}.*$/gm, '') // sub-headings
    .replace(/\n\s*\n/g, ',') // paragraphs
    .replace(/\*\*[^*\n]*\*\*\s*:?|^[ \t]*[-*]?[ \t]*[^\n:,]{1,30}:/gm, ',') // "**Languages**: ...", "Tools: ..."
    .replace(/^\s*[-*]\s+/gm, ',') // bullets
    .replace(/\([^()]*\)/g, '') // "(early-stage)"
    .replace(/\s*\n\s*/g, ' ') // a list wrapped over lines
    .split(/[,;|•·]+/)
    .map((s) => s.replace(/^and\s+/i, '').replace(/\.$/, '').trim())
    .filter((s) => s.length >= 1 && s.length <= 30 && /\w/.test(s));
  const where = /^[ \t]*[-*]?[ \t]*Location[^:\n]*:[ \t]*(.*)$/im.exec(profile)?.[1]?.trim() ?? '';
  const places = where
    // "Lisbon, Portugal (remote welcome)": brackets say how, not where (remote is read from the whole line).
    .replace(/\([^()]*\)/g, ' ')
    .split(/[,;/]+|\band\b|\bor\b/i)
    // "Hyderabad remote ok" -> "Hyderabad": whole words that say how, not where, are left out.
    .map((p) => p.split(/[\s()]+/).filter((w) => w && !NOT_A_PLACE.has(w.toLowerCase())).join(' '))
    .filter((p) => p.length >= 2 && p.length <= 40);
  const said = /^[ \t]*[-*]?[ \t]*Level\s*:[ \t]*(.*)$/im.exec(profile)?.[1] ?? '';
  return {
    roles: keywordsFrom('', profile),
    skills: [...new Map(skills.map((s) => [s.toLowerCase(), s])).values()].slice(0, SKILLS_MAX),
    places,
    remote: /remote/i.test(where),
    anywhere: /relocat/i.test(where), // willing to move: no place is too far
    level: levelOf(said) || levelOf(section(profile, 'Target roles')),
    // What the profile leaves out, so the Jobs window can say what would make the search closer.
    hasTargets: splitList(section(profile, 'Target roles').replace(/^\s*[-*]\s*/gm, '')).length > 0,
    hasLocation: Boolean(where),
  };
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SKILL_MATCHERS = new Map();
/** Does `text` name this skill as a word? "Go" is not in "good", "C" is not in "React", "C++" is itself. */
const names = (text, skill) => {
  let re = SKILL_MATCHERS.get(skill);
  if (!re) {
    re = new RegExp(`(?<![\\w+#.])${escape(skill)}(?![\\w+#])`, skill.length <= 2 ? '' : 'i');
    SKILL_MATCHERS.set(skill, re);
  }
  return re.test(text);
};

/** A role matches a title when every word of it (bar a level word) is in the title. */
// Titles say the same job these ways: a role's "developer" is found in "React Engineer" too.
const SAME_JOB = ['developer', 'engineer', 'programmer', 'dev'];
const roleWords = (role) => role.replace(SENIOR, ' ').replace(JUNIOR, ' ').split(/[\s-]+/).filter((w) => w.length >= 2);
const hasWord = (s, w) => (SAME_JOB.includes(w) ? SAME_JOB.some((x) => s.includes(x)) : s.includes(w));
const matches = (roles, ...texts) =>
  !roles.length || roles.some((r) => {
    const words = roleWords(r);
    return texts.some((t) => {
      const s = String(t ?? '').toLowerCase();
      return words.length ? words.every((w) => hasWord(s, w)) : s.includes(r);
    });
  });

/**
 * Why a job does not fit the profile, or '' when it does. Level: a junior is not shown senior posts and
 * the other way round. Place: a post in a place the profile does not name is dropped, unless it is
 * remote or the person would relocate; a post with no place is kept.
 */
export function misfit(job, me) {
  const title = String(job.title ?? '');
  if (me.level === 'junior' && SENIOR.test(title) && !JUNIOR.test(title)) return 'level';
  if (me.level === 'senior' && JUNIOR.test(title)) return 'level';
  const where = String(job.where ?? '').toLowerCase();
  if (!where || me.anywhere) return '';
  // Remote, but often only from some countries ("Remote (US)", Himalayas' country list).
  if (/remote|anywhere|worldwide/.test(where)) return remoteElsewhere(job.restrictions ?? where, me.places) ? 'place' : '';
  if (!me.places.length) return '';
  return me.places.some((p) => where.includes(p.toLowerCase())) ? '' : 'place';
}

// Where a remote job may be open, by country, with the regions boards use for them. Only what is
// named here is judged: a restriction Kadhai does not know never hides a job.
const REGIONS = {
  europe: ['europe', 'eu', 'emea', 'eea'],
  americas: ['americas', 'north america'],
  latam: ['latam', 'latin america', 'south america', 'americas'],
  apac: ['apac', 'asia', 'asia pacific', 'south asia', 'southeast asia'],
  mena: ['emea', 'middle east', 'mena'],
  africa: ['emea', 'africa'],
  oceania: ['apac', 'oceania'],
};
const COUNTRIES = {
  'united states': 'americas', canada: 'americas', mexico: 'latam', brazil: 'latam', argentina: 'latam', colombia: 'latam', chile: 'latam', peru: 'latam',
  'united kingdom': 'europe', ireland: 'europe', germany: 'europe', france: 'europe', spain: 'europe', portugal: 'europe', italy: 'europe', netherlands: 'europe',
  belgium: 'europe', switzerland: 'europe', austria: 'europe', poland: 'europe', sweden: 'europe', norway: 'europe', denmark: 'europe', finland: 'europe',
  czechia: 'europe', romania: 'europe', ukraine: 'europe', greece: 'europe', hungary: 'europe', bulgaria: 'europe', serbia: 'europe', croatia: 'europe',
  turkey: 'mena', israel: 'mena', egypt: 'mena', 'united arab emirates': 'mena', 'saudi arabia': 'mena', qatar: 'mena', morocco: 'mena',
  nigeria: 'africa', kenya: 'africa', ghana: 'africa', 'south africa': 'africa',
  india: 'apac', pakistan: 'apac', bangladesh: 'apac', 'sri lanka': 'apac', nepal: 'apac', singapore: 'apac', malaysia: 'apac', indonesia: 'apac',
  philippines: 'apac', vietnam: 'apac', thailand: 'apac', japan: 'apac', 'south korea': 'apac', china: 'apac', 'hong kong': 'apac', taiwan: 'apac',
  australia: 'oceania', 'new zealand': 'oceania',
};
const COUNTRY_NAMES = { usa: 'united states', us: 'united states', 'u.s.': 'united states', 'united states of america': 'united states', america: 'united states', uk: 'united kingdom', 'great britain': 'united kingdom', britain: 'united kingdom', england: 'united kingdom', uae: 'united arab emirates', 'czech republic': 'czechia', korea: 'south korea' };
const countryOf = (name) => {
  const n = String(name).toLowerCase().trim();
  const c = COUNTRY_NAMES[n] ?? n;
  return COUNTRIES[c] ? c : '';
};
const KNOWN_WHERE = [...new Set([...Object.keys(COUNTRIES), ...Object.keys(COUNTRY_NAMES), ...Object.values(REGIONS).flat()])].sort((a, b) => b.length - a.length);
const KNOWN_RE = new RegExp(`(?<![\\w.])(${KNOWN_WHERE.map((w) => w.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|')})(?![\\w])`, 'gi');

/**
 * A remote job that names where it is open, none of which is where the person is. `restrictions` is a
 * list of countries (Himalayas: empty means worldwide) or the job's place text ("Remote (US)").
 * The person must name a known country in their Location, or nothing is judged.
 */
export function remoteElsewhere(restrictions, places) {
  const mine = places.map(countryOf).filter(Boolean);
  if (!mine.length) return false;
  const reach = new Set(mine.flatMap((c) => [c, ...REGIONS[COUNTRIES[c]]]));
  let named;
  if (Array.isArray(restrictions)) named = restrictions.map((r) => countryOf(r) || String(r).toLowerCase());
  else {
    if (/anywhere|worldwide|global/i.test(restrictions)) return false;
    named = [...String(restrictions).matchAll(KNOWN_RE)].map((m) => countryOf(m[1]) || m[1].toLowerCase());
  }
  if (!named.length) return false;
  return !named.some((n) => reach.has(n));
}

/** The profile's skills a posting names, best known first (the order the person wrote them). */
export const skillsIn = (me, ...texts) => {
  const text = texts.map((t) => String(t ?? '')).join('\n');
  return me.skills.filter((s) => names(text, s));
};

/** One checklist line. `key` is what makes a job appear once. */
export function jobLine({ key, title, company, where, source, url, skills = [] }) {
  const link = safeUrl(url);
  const parts = [`**${oneLine(title, 120) || 'Untitled'}**${company ? ` - ${oneLine(company, 80)}` : ''}`];
  if (where) parts.push(oneLine(where, 80));
  if (skills.length) parts.push(`fits: ${oneLine(skills.slice(0, 6).join(', '), 120)}`);
  parts.push(`${source}${link ? ` [link](${link})` : ''}`);
  return `- [ ] ${parts.join(' | ')} \`job:${key}\``;
}

/** Every job line of the file: { index, key, ticked, done, url, title }. */
export function parseFound(text) {
  let found = ''; // the "## 2026-12-02 (keywords)" heading the line sits under
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line, index) => {
      const heading = /^##\s+(\d{4}-\d{2}-\d{2})/.exec(line);
      if (heading) found = heading[1];
      const m = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)`job:([^`\s]+)`(.*)$/.exec(line);
      if (!m) return null;
      // "**Title** - Company | where | fits: a, b | source [link](url)"
      const parts = m[2].replace(/\[link\]\([^)]*\)/, '').split(' | ').map((p) => p.trim()).filter(Boolean).slice(1);
      const fits = parts.find((p) => p.startsWith('fits: '));
      const rest = parts.filter((p) => p !== fits);
      return {
        found,
        where: rest.length > 1 ? rest[0] : '',
        source: rest.at(-1) ?? '',
        fits: fits ? fits.slice(6).split(',').map((s) => s.trim()).filter(Boolean) : [],
        note: /->\s*(.*)$/.exec(m[4])?.[1]?.trim() ?? '',
        index,
        key: m[3],
        ticked: m[1].toLowerCase() === 'x',
        done: /->\s*(applied|not applied|needs)/i.test(m[4]),
        // The file may be written by anyone (an agent too): only a web address counts as the job's link.
        url: /\[link\]\((https?:\/\/[^)\s]+)\)/i.exec(m[2])?.[1] ?? '',
        title: m[2].replace(/\[link\]\([^)]*\)/, '').replace(/\*\*/g, '').replace(/\s+\|\s*$/, '').trim(),
        role: /\*\*(.+?)\*\*/.exec(m[2])?.[1] ?? '',
        company: /\*\*.+?\*\* - ([^|]+?)\s*(\||$)/.exec(m[2])?.[1] ?? '',
      };
    })
    .filter(Boolean);
}

/** Tool text that should be JSON (Tsenta answers JSON as text); null when it is not. */
function json(text) {
  const s = String(text ?? '');
  if (s.startsWith('ERROR:')) throw new Error(clip(s.slice(6).trim(), 200));
  try {
    return JSON.parse(s);
  } catch {
    const m = /[[{][\s\S]*[\]}]/.exec(s);
    try {
      return m ? JSON.parse(m[0]) : null;
    } catch {
      return null;
    }
  }
}

export class Jobs {
  #pending = new Set();
  #timer = null;
  #unsubscribe = null;

  constructor({ workspace, toolbox, bus = null, fetch = globalThis.fetch, now = () => new Date(), wordDelayMs = WORD_DELAY_MS }) {
    this.workspace = workspace;
    this.toolbox = toolbox; // a function: the toolbox can be swapped (tests, reconnects)
    this.fetch = fetch;
    this.now = now;
    this.busy = false;
    this.wordDelayMs = wordDelayMs;
    // A resume or cover letter saved by anyone (a cook, the editor, another program, this class when it
    // adds a tracker row) gets its copy. No loop is possible: the copies are .docx and .xlsx, never .md.
    this.#unsubscribe = bus?.subscribe(({ type, data }) => {
      if (type === 'fs:write' && !data?.deleted) this.#queueWord([data.path]);
      else if (type === 'fs:change') this.#queueWord(data?.paths ?? []);
    }) ?? null;
  }

  close() {
    this.#unsubscribe?.();
    clearTimeout(this.#timer);
  }

  #queueWord(paths) {
    const wanted = paths.filter((p) => typeof p === 'string' && WORD_SOURCE.test(p));
    if (!wanted.length) return;
    for (const p of wanted) this.#pending.add(p);
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#flushWord(), this.wordDelayMs);
    this.#timer.unref?.();
  }

  async #flushWord() {
    const paths = [...this.#pending];
    this.#pending.clear();
    if (!(await this.workspace.exists(KIT_MARK).catch(() => false))) return; // not a Job hunt folder
    for (const p of paths) await this.toWord(p).catch(() => {});
  }

  /**
   * The Word file for one resume.md or cover-letter.md, written beside it as <Name>_Resume.docx or
   * <Name>_Cover_Letter.docx, the name taken from the resume's "# Name" line (a recruiter sees the file
   * name). Returns its path, or '' when there is nothing to write (the file is gone, or still the template).
   */
  async toWord(mdPath) {
    if (!WORD_SOURCE.test(mdPath) || !(await this.workspace.exists(mdPath))) return '';
    const md = (await this.workspace.readFile(mdPath)).content;
    if (SHEET_SOURCE.test(mdPath)) {
      // Kept from the Markdown: change the tracker in applications.md (or ask the crew), the sheet follows.
      const file = mdPath.replace(/\.md$/i, '.xlsx');
      await this.workspace.writeFile(file, tableToXlsx(md, { sheet: 'Applications' }), { owner: OWNER });
      return file;
    }
    const dir = mdPath.includes('/') ? mdPath.slice(0, mdPath.lastIndexOf('/') + 1) : '';
    const letter = /cover-letter\.md$/i.test(mdPath);
    let name = /^#\s+(.+)$/m.exec(md)?.[1] ?? '';
    if (letter || !name) {
      for (const resume of [`${dir}resume.md`, 'resume.md']) {
        if (name && !letter) break;
        if (await this.workspace.exists(resume)) name = /^#\s+(.+)$/m.exec((await this.workspace.readFile(resume)).content)?.[1] ?? name;
        if (name) break;
      }
    }
    if (/^your name$/i.test(name.trim()) && !letter) return ''; // the kit's template, not filled in yet
    const stem = name.replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 60);
    const kind = letter ? 'Cover_Letter' : 'Resume';
    const file = `${dir}${stem && !/^your_name$/i.test(stem) ? `${stem}_` : ''}${kind}.docx`;
    const title = `${name.trim() || kind.replace('_', ' ')} - ${kind.replace('_', ' ')}`;
    await this.workspace.writeFile(file, markdownToDocx(md, { title }), { owner: OWNER });
    return file;
  }

  /** Word files for every resume and cover letter in the folder (the button; saves make them by themselves). */
  async wordFiles() {
    const files = (await this.workspace.tree({ maxEntries: 5000 })).filter((f) => f.type === 'file' && WORD_SOURCE.test(f.path)).slice(0, WORD_MAX);
    const made = [];
    for (const f of files) {
      const out = await this.toWord(f.path);
      if (out) made.push(out);
    }
    return { made };
  }

  #has(tool) {
    return this.toolbox().tools().some((t) => t.name === tool);
  }

  async #read() {
    return (await this.workspace.exists(FOUND_FILE)) ? (await this.workspace.readFile(FOUND_FILE)).content : '';
  }

  /** What the dashboard shows before it asks: the sources, and whether Tsenta is connected. */
  status() {
    return { file: FOUND_FILE, tsenta: this.#has(TSENTA_APPLY), sources: [...(this.#has(TSENTA_FIND) ? ['Tsenta'] : []), ...FEEDS.map((f) => f.label), ...SEARCHED, 'Hacker News: Who is hiring'] };
  }

  async #tsenta(keywords) {
    if (!this.#has(TSENTA_FIND)) return null;
    const args = { limit: PER_SOURCE, datePosted: '7d', ...(keywords.length ? { search: keywords.join('|') } : {}) };
    const data = json(await this.toolbox().call(TSENTA_FIND, args));
    const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
    return jobs.filter((j) => j?.id).map((j) => ({
      key: `tsenta:${oneLine(j.id, 80).replace(/\s/g, '')}`,
      title: j.title,
      company: j.companyName,
      where: [j.workplaceType, ...(Array.isArray(j.locations) ? j.locations.slice(0, 2) : [])].filter(Boolean).map((x) => (typeof x === 'string' ? x : x?.name ?? '')).filter(Boolean).join(', '),
      source: `Tsenta${Number.isFinite(j.matchScore) ? ` ${Math.round(j.matchScore)}% match` : ''}${j.isSupportedAts === false ? ' (apply on the site)' : ''}`,
      url: j.url,
      text: [j.title, typeof j.description === 'string' ? j.description : '', Array.isArray(j.skills) ? j.skills.join(', ') : ''].join('\n'),
    }));
  }

  async #feed(feed, keywords) {
    const items = await runService({ service: 'rss', action: 'read' }, { url: feed.url, limit: '30' }, { fetch: this.fetch });
    return items
      // Titles only: a posting's text mentions "engineer" whatever the job is.
      .filter((i) => matches(keywords, i.title))
      .slice(0, PER_SOURCE)
      .map((i) => {
        // "Company: Title" is how WWR names its items.
        const [company, title] = /^([^:]{2,60}):\s+(.+)$/.exec(i.title)?.slice(1) ?? ['', i.title];
        return { key: `${feed.id}:${shortId(i.link || i.id || i.title)}`, title, company, where: 'Remote', source: feed.label, url: i.link, text: `${i.title}\n${i.summary ?? ''}` };
      });
  }

  async #jobicy(keywords) {
    if (!keywords.length) return [];
    // tag: commas are OR, words inside one are AND (Jobicy's docs). Newest first, last 7 days.
    const url = `${JOBICY_API}?count=50&tag=${encodeURIComponent(keywords.join(','))}`;
    const data = await request(this.fetch, url, { name: 'Jobicy' });
    return (data.jobs ?? [])
      .filter((j) => matches(keywords, decodeHtml(j.jobTitle ?? '')))
      .slice(0, PER_SOURCE)
      .map((j) => {
        const geo = oneLine(decodeHtml(j.jobGeo ?? ''), 60);
        return {
          key: `jobicy:${shortId(String(j.id ?? j.url))}`,
          title: decodeHtml(j.jobTitle ?? ''),
          company: decodeHtml(j.companyName ?? ''),
          where: !geo || /anywhere/i.test(geo) ? 'Remote, anywhere' : `Remote (${geo})`,
          source: 'Jobicy',
          url: j.url,
          text: `${j.jobTitle}\n${decodeHtml(withoutTags(j.jobExcerpt ?? ''))}\n${decodeHtml(withoutTags(j.jobDescription ?? '')).slice(0, 4000)}`,
        };
      });
  }

  async #himalayas(keywords, me = { places: [] }) {
    const seen = new Set();
    const jobs = [];
    // Jobs open to where the person is, when the profile names a country (one per search, by name).
    const country = me.places.find((p) => countryOf(p));
    const near = country ? `&country=${encodeURIComponent(country)}` : '';
    // One search per role (its q is free text); a page each, cached by Himalayas for an hour.
    for (const q of keywords.slice(0, 3)) {
      const data = await request(this.fetch, `${HIMALAYAS_SEARCH}?q=${encodeURIComponent(q)}${near}&sort=recent`, { name: 'Himalayas' });
      for (const j of data.jobs ?? []) {
        const id = j.guid || j.applicationLink;
        if (!id || seen.has(id) || !matches(keywords, decodeHtml(j.title ?? ''))) continue;
        seen.add(id);
        const where = Array.isArray(j.locationRestrictions) ? j.locationRestrictions.map(String) : [];
        // "Remote (India +106 more)" rather than "Remote (Albania, Algeria, Angola +104 more)".
        const mine = where.findIndex((w) => country && countryOf(w) === countryOf(country));
        if (mine > 0) where.unshift(...where.splice(mine, 1));
        jobs.push({
          key: `himalayas:${shortId(id)}`,
          title: decodeHtml(j.title ?? ''),
          company: decodeHtml(j.companyName ?? ''),
          where: !where.length ? 'Remote, worldwide' : `Remote (${where.length > 3 ? `${where.slice(0, 3).join(', ')} +${where.length - 3} more` : where.join(', ')})`,
          restrictions: where.length ? where : undefined,
          source: 'Himalayas',
          url: j.applicationLink || j.guid,
          text: `${j.title}\n${decodeHtml(withoutTags(j.excerpt ?? ''))}\n${decodeHtml(withoutTags(j.description ?? '')).slice(0, 4000)}`,
        });
      }
    }
    return jobs.slice(0, PER_SOURCE);
  }

  async #hackerNews(keywords) {
    const name = 'Hacker News';
    const latest = await request(this.fetch, `${HN_SEARCH}/search_by_date?tags=story,author_whoishiring&hitsPerPage=5`, { name });
    const story = (latest.hits ?? []).find((h) => /who is hiring/i.test(h.title ?? ''));
    if (!story) return [];
    const query = keywords.length ? `&query=${encodeURIComponent(keywords.join(' '))}&optionalWords=${encodeURIComponent(keywords.join(' '))}` : '';
    const found = await request(this.fetch, `${HN_SEARCH}/search?tags=comment,story_${encodeURIComponent(story.objectID)}&hitsPerPage=50${query}`, { name });
    return (found.hits ?? [])
      .filter((h) => String(h.parent_id) === String(story.objectID)) // top-level: one per company
      // The role is named on the first line ("Company | Role | Place"): the rest of a post mentions
      // all sorts of words ("data" and "analyst" in a developer's post).
      .filter((h) => matches(keywords, decodeHtml(h.comment_text).split('\n')[0]))
      .slice(0, PER_SOURCE)
      .map((h) => {
        // The convention is "Company | Role | Place | ...", on the first line.
        const post = decodeHtml(h.comment_text);
        const first = post.split('\n')[0];
        const fields = first.split('|').map((f) => f.replace(/\*/g, '').trim()).filter((f) => f && !/^https?:\/\//i.test(f));
        return {
          key: `hn:${h.objectID}`,
          company: fields[0],
          title: fields[1] || 'see the post',
          where: fields.slice(2, 4).join(', '),
          source: 'HN Who is hiring',
          url: `https://news.ycombinator.com/item?id=${h.objectID}`,
          text: post,
        };
      });
  }

  /** Look in every source; add the new jobs to jobs/found.md. Returns { added, sources: [{ label, count, error }], keywords }. */
  async find({ keywords: given = '' } = {}) {
    if (this.busy) throw fail('Already looking or applying - wait for it to finish', 409);
    this.busy = true;
    try {
      const profile = (await this.workspace.exists('profile.md')) ? (await this.workspace.readFile('profile.md')).content : '';
      const me = profileFrom(profile);
      const keywords = keywordsFrom(given, profile);
      const tasks = [
        ['Tsenta', () => this.#tsenta(keywords)],
        ...FEEDS.map((feed) => [feed.label, () => this.#feed(feed, keywords)]),
        ['Jobicy', () => this.#jobicy(keywords)],
        ['Himalayas', () => this.#himalayas(keywords, me)],
        ['Hacker News: Who is hiring', () => this.#hackerNews(keywords)],
      ];
      const results = await Promise.all(tasks.map(async ([label, run]) => {
        try {
          return { label, jobs: await run() };
        } catch (err) {
          return { label, jobs: [], error: clip(err.message, 160) };
        }
      }));
      const text = await this.#read();
      const known = new Set(parseFound(text).map((j) => j.key));
      const fresh = [];
      const sources = [];
      const skipped = { level: 0, place: 0 };
      for (const r of results) {
        if (r.jobs === null) continue; // Tsenta is not connected
        let count = 0;
        for (const job of r.jobs) {
          if (!job.key || known.has(job.key)) continue;
          const why = misfit(job, me);
          if (why) {
            skipped[why]++;
            continue;
          }
          known.add(job.key);
          fresh.push({ ...job, skills: skillsIn(me, job.title, job.text) });
          count++;
        }
        sources.push({ label: r.label, count, ...(r.error ? { error: r.error } : {}) });
      }
      // The posts that name more of the person's skills first; the sort is stable, so ties keep source order.
      fresh.sort((a, b) => b.skills.length - a.skills.length);
      if (fresh.length) {
        const date = today(this.now());
        const body = `${text ? text.replace(/\s*$/, '\n') : HEADER}\n## ${date}${keywords.length ? ` (${keywords.join(', ')})` : ''}\n\n${fresh.map(jobLine).join('\n')}\n`;
        await this.workspace.writeFile(FOUND_FILE, body, { owner: OWNER });
      }
      const used = { roles: me.roles.length, skills: me.skills.length, places: me.places, remote: me.remote, anywhere: me.anywhere, level: me.level };
      return { added: fresh.length, sources, keywords, skipped, profile: used, file: FOUND_FILE };
    } finally {
      this.busy = false;
    }
  }

  /**
   * Everything the Jobs window shows, read from the files each time (they are the state, and agents or the
   * person may change them): whether the folder is set up, the profile and what it lacks, the jobs found
   * (newest search first) and the application tracker.
   */
  async board() {
    const ready = (await this.workspace.exists(KIT_MARK)) && (await this.workspace.exists('profile.md'));
    const profileText = (await this.workspace.exists('profile.md')) ? (await this.workspace.readFile('profile.md')).content : '';
    const me = profileFrom(profileText);
    const jobs = parseFound(await this.#read()).map(({ index, ...job }) => ({ ...job, how: howOf(job) }));
    // Newest search first; inside one search the file's order is already best fit first.
    const order = [...new Set(jobs.map((j) => j.found))].reverse();
    jobs.sort((a, b) => order.indexOf(a.found) - order.indexOf(b.found));
    const tracker = (await this.workspace.exists(TRACKER)) ? tableRows((await this.workspace.readFile(TRACKER)).content) : [];
    const [head = [], ...rows] = tracker;
    return {
      ready,
      ...this.status(),
      profile: { exists: Boolean(profileText.trim()), roles: me.roles, skills: me.skills.length, places: me.places, remote: me.remote, level: me.level, hasTargets: me.hasTargets, hasLocation: me.hasLocation },
      jobs,
      applications: { head, rows: rows.map((cells, i) => ({ i, cells })), statuses: STATUSES },
    };
  }

  /** Tick or untick one job in jobs/found.md (the window's checkbox). */
  async tick(key, on) {
    await this.#edit(key, (line) => line.replace(/\[( |x|X)\]/, on ? '[x]' : '[ ]'));
  }

  /** The person applied on the company's own site: say so on the line, untick it, and add it to the tracker. */
  async markApplied(key) {
    const job = parseFound(await this.#read()).find((j) => j.key === key);
    if (!job) throw fail('That job is not in jobs/found.md any more', 404);
    if (job.done) throw fail('That job already says what happened to it');
    const date = today(this.now());
    await this.#edit(key, (line) => `${line.replace(/\[( |x|X)\]/, '[ ]').replace(/\s+$/, '')} -> applied ${date} (by you)`);
    await this.#track([job], new Map([[key, { ok: true, status: '', by: 'you' }]]));
  }

  /** Change one cell of the tracker (status or next step) in applications.md; the Excel copy follows. */
  async setApplication(i, { company, column, value }) {
    if (!(await this.workspace.exists(TRACKER))) throw fail('There is no applications.md in this folder', 404);
    const text = (await this.workspace.readFile(TRACKER)).content;
    const lines = text.split(/\r?\n/);
    const tableLines = lines.map((l, n) => [l.trim(), n]).filter(([l]) => l.startsWith('|') && !/^\|[\s:|-]+\|?$/.test(l));
    const [headLine, ...rowLines] = tableLines;
    const head = tableRows(headLine?.[0] ?? '')[0] ?? [];
    const col = head.findIndex((h) => h.toLowerCase() === String(column).toLowerCase());
    if (col < 0) throw fail(`applications.md has no "${column}" column`);
    const row = rowLines[i];
    if (!row) throw fail('That application is not in applications.md any more', 404);
    const cells = tableRows(row[0])[0];
    // The row moved (someone edited the file meanwhile): refuse rather than change another company's line.
    if (company !== undefined && (cells[head.findIndex((h) => /company/i.test(h))] ?? '') !== company) throw fail('applications.md changed meanwhile: look again', 409);
    while (cells.length < head.length) cells.push('');
    cells[col] = oneLine(value, 120) || '-';
    // tableRows unescaped "\|" and "\\" inside cells: escape them again, or the row would gain columns.
    lines[row[1]] = `| ${cells.map(escapeCell).join(' | ')} |`;
    await this.workspace.writeFile(TRACKER, lines.join(text.includes('\r\n') ? '\r\n' : '\n'), { owner: OWNER });
  }

  async #edit(key, change) {
    // Find jobs and Apply rewrite the file from what they read: a tick made meanwhile would be lost.
    if (this.busy) throw fail('Kadhai is finding or applying right now - try again in a moment', 409);
    const text = await this.#read();
    const job = parseFound(text).find((j) => j.key === key);
    if (!job) throw fail('That job is not in jobs/found.md any more', 404);
    const lines = text.split(/\r?\n/);
    lines[job.index] = change(lines[job.index]);
    await this.workspace.writeFile(FOUND_FILE, lines.join(text.includes('\r\n') ? '\r\n' : '\n'), { owner: OWNER });
  }

  /** The ticked lines not yet applied to, as the dashboard shows them before asking. */
  async ticked() {
    return parseFound(await this.#read())
      .filter((j) => j.ticked && !j.done)
      .slice(0, APPLY_MAX)
      // A Hacker News post is a thread, not a job form: it is applied to from the company's own page.
      .map(({ key, title, url }) => ({ key, title, url, how: howOf({ key, url }) }));
  }

  /**
   * Apply, through Tsenta, to the jobs the person agreed to: only keys that are both in `keys` (what the
   * dashboard showed them) and still ticked in the file. One call per job, in order; a run out of
   * applications or a missing profile stops the rest. Each line then says what happened.
   */
  async apply(keys = []) {
    if (!Array.isArray(keys) || !keys.length) throw fail('Choose the jobs to apply to');
    if (!this.#has(TSENTA_APPLY)) throw fail('Connect Tsenta first (Connect > Tsenta): it is what applies for you', 409);
    if (this.busy) throw fail('Already looking or applying - wait for it to finish', 409);
    this.busy = true;
    try {
      const agreed = new Set(keys.map(String));
      const chosen = (await this.ticked()).filter((j) => agreed.has(j.key));
      if (!chosen.length) throw fail('None of those jobs is still ticked in jobs/found.md');
      const outcomes = new Map();
      let stop = '';
      for (const job of chosen) {
        if (stop) {
          outcomes.set(job.key, { ok: false, note: `not applied: ${stop}`, stopped: true });
          continue;
        }
        if (job.how === 'none') {
          outcomes.set(job.key, { ok: false, note: job.key.startsWith('hn:') ? 'not applied: apply from the post (the company says how)' : 'not applied: no link to apply with' });
          continue;
        }
        try {
          const outcome = await this.#applyOne(job);
          outcomes.set(job.key, outcome);
          if (outcome.stop) stop = outcome.stop;
        } catch (err) {
          outcomes.set(job.key, { ok: false, note: `not applied: ${oneLine(err.message, 160)}` });
        }
      }
      await this.#mark(outcomes);
      return {
        results: chosen.map((j) => ({ key: j.key, title: j.title, ...outcomes.get(j.key) })),
        file: FOUND_FILE,
      };
    } finally {
      this.busy = false;
    }
  }

  async #applyOne(job) {
    let args;
    if (job.how === 'tsenta') {
      args = { jobId: job.key.slice('tsenta:'.length) };
    } else {
      // A posting from a feed: Tsenta reads it first when it can, as its own tool asks.
      args = { url: job.url };
      if (this.#has(TSENTA_DESCRIBE)) {
        try {
          const text = String(await this.toolbox().call(TSENTA_DESCRIBE, { url: job.url }));
          if (text && !text.startsWith('ERROR:')) args.jobDescription = text.slice(0, 10000);
        } catch {
          // Apply with the address alone, as the tool says.
        }
      }
    }
    const answer = String(await this.toolbox().call(TSENTA_APPLY, args));
    const data = json(answer);
    const result = Array.isArray(data?.results) ? data.results[0] : data;
    const date = today(this.now());
    if (data?.status === 'needs_confirmation' || data?.confirmUrl) {
      const link = safeUrl(data.confirmUrl);
      return { ok: false, note: `needs your confirmation on Tsenta${link ? `: ${link}` : ''}`, confirmUrl: link };
    }
    if (result?.success === true) {
      const status = result.status ? ` (${oneLine(result.status, 40)})` : '';
      return { ok: true, note: `applied ${date}${status}`, status: result.status ?? '' };
    }
    const why = oneLine(result?.error ?? result?.message ?? data?.summary ?? answer, 160) || 'Tsenta did not say why';
    const stop = /out of applications|profile is missing/i.test(why) ? why : '';
    return { ok: false, note: `not applied: ${why}`, stop };
  }

  /** Write what happened at the end of each line, re-reading the file so edits made meanwhile are kept. */
  async #mark(outcomes) {
    const text = await this.#read();
    const lines = text.split(/\r?\n/);
    for (const job of parseFound(text)) {
      const outcome = outcomes.get(job.key);
      if (!outcome || outcome.stopped || job.done) continue;
      lines[job.index] = `${lines[job.index].replace(/\s+$/, '')} -> ${outcome.note}`;
    }
    await this.workspace.writeFile(FOUND_FILE, lines.join(text.includes('\r\n') ? '\r\n' : '\n'), { owner: OWNER });
    await this.#track(parseFound(text).filter((j) => outcomes.get(j.key)?.ok || outcomes.get(j.key)?.confirmUrl), outcomes);
  }

  /** One row per application in applications.md, the kit's tracker, when the folder has it. */
  async #track(jobs, outcomes) {
    if (!jobs.length || !(await this.workspace.exists(TRACKER))) return;
    const date = today(this.now());
    const cell = (s) => escapeCell(oneLine(s, 80) || '-');
    const rows = jobs.map((j) => {
      const outcome = outcomes.get(j.key);
      const status = outcome.by === 'you' ? 'applied' : outcome.ok ? `applied via Tsenta${outcome.status ? ` (${oneLine(outcome.status, 30)})` : ''}` : 'confirm on Tsenta';
      const next = outcome.ok ? 'wait for a reply' : outcome.confirmUrl;
      return `| ${date} | ${cell(j.company)} | ${cell(j.role)} | ${j.url ? `[link](${j.url})` : '-'} | ${status} | ${next} |`;
    });
    const text = (await this.workspace.readFile(TRACKER)).content;
    await this.workspace.writeFile(TRACKER, `${text.replace(/\s*$/, '\n')}${rows.join('\n')}\n`, { owner: OWNER });
  }
}
