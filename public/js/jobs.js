import { $, h, toast } from './util.js';
import { emit, on } from './store.js';
import { api } from './api.js';
import { useStarter } from './starters.js';

/**
 * The Jobs window (src/core/jobs.js): find jobs that fit the profile, tick some, apply to them through
 * Tsenta or mark them applied by hand, and keep the application tracker - without opening a Markdown
 * file. The files stay the state (jobs/found.md, applications.md, profile.md): this window reads them
 * through one call and changes them through small ones, so agents, flows and the editor see the same.
 *
 * Applying is the person's choice job by job: only what they ticked is shown in the confirmation, and the
 * server applies only to jobs that are still ticked in the file. No model is involved anywhere here.
 */

const FILE = 'jobs/found.md';
const WATCHED = new Set([FILE, 'applications.md', 'profile.md', 'resume.html']);
const PROFILE_FROM_RESUME =
  'Read my attached resume and fill in profile.md, keeping its sections: Contact (with a "Location:" line saying where I can work and whether remote is fine), Target roles (the roles this resume fits, one per line), Experience, Projects, Skills, Education, Certifications. Only facts from the resume: invent nothing, and leave a section empty if the resume says nothing for it.';

let board = null;
let view = 'found';
let confirming = false;
let busy = false;
let said = '';

const dialog = () => $('#jobs-dialog');
const body = () => $('#jobs-body');

async function load() {
  try {
    board = await api.jobBoard();
  } catch (err) {
    board = null;
    said = err.message;
  }
  render();
}

/** Open the window (the taskbar button, the palette, the projects card). */
export async function openJobs() {
  const d = dialog();
  if (!d.open) d.showModal();
  await load();
}

function setBusy(on, line = '') {
  busy = on;
  if (line) said = line;
  render();
}

// ---------------------------------------------------------------- setting up

function setup() {
  const go = h('button', { class: 'btn primary', type: 'button' }, 'Set up job hunt in this folder');
  go.onclick = async () => {
    go.disabled = true;
    try {
      const out = await api.applyKit('job-hunt');
      toast(`Set up: ${out.added?.length ?? 0} added${out.kept?.length ? `, ${out.kept.length} kept as they were` : ''}.`, 'ok');
      await load();
    } catch (err) {
      toast(err.message, 'err');
      go.disabled = false;
    }
  };
  return h('div', { class: 'jobs-setup' },
    h('p', null, 'Kadhai keeps your job search in the open folder: your profile, your resumes, the jobs it finds and the applications you send.'),
    h('p', { class: 'muted' }, 'Setting up adds profile.md, rules.md, resume.md, jd.md, applications.md and resume.html, two flows and a Career coach agent. Anything already in the folder is kept. A folder of its own is best: open one with the folder button first.'),
    go);
}

// ---------------------------------------------------------------- the profile

function profileCard(p) {
  const facts = [];
  if (p.roles.length) facts.push(`looking for ${p.roles.join(', ')}`);
  if (p.skills) facts.push(`${p.skills} skills`);
  if (p.places.length || p.remote) facts.push([...p.places, ...(p.remote ? ['remote'] : [])].join(', '));
  if (p.level) facts.push(`${p.level} roles`);
  const tips = [];
  if (!p.exists) tips.push('Your profile is empty. Fill it in so the search knows what fits you.');
  else {
    if (!p.hasTargets) tips.push(p.roles.length ? 'No target roles: searching for your past job titles. Add the roles you want under "## Target roles".' : 'Add the roles you want under "## Target roles".');
    if (!p.skills) tips.push('Add your skills under "## Skills": the best matches come first.');
    if (!p.hasLocation) tips.push('Add a "Location:" line (a city, and "remote ok" if it is): jobs in other places are then left out.');
  }
  const open = h('button', { class: 'btn sm', type: 'button' }, 'Open profile.md');
  open.onclick = () => {
    dialog().close();
    emit('openfile', { path: 'profile.md' });
  };
  const fill = h('button', { class: 'btn sm', type: 'button', title: 'Puts a request in the chat box: attach your resume (PDF or Word) and press Send' }, 'Fill it from my resume');
  fill.onclick = () => {
    dialog().close();
    useStarter({ text: PROFILE_FROM_RESUME, attach: true });
  };
  return h('div', { class: 'jobs-profile' },
    h('div', { class: 'jobs-profile-line' }, h('strong', null, 'Your profile'), h('span', { class: 'muted' }, facts.length ? facts.join(' · ') : 'nothing in it yet')),
    ...(tips.length ? [h('ul', { class: 'jobs-tips' }, ...tips.map((t) => h('li', null, t)))] : []),
    h('div', { class: 'dialog-actions' }, open, fill));
}

// ---------------------------------------------------------------- finding

function searchRow() {
  const words = h('input', { type: 'search', class: 'jobs-words', placeholder: 'optional: react developer, frontend', ariaLabel: 'Job keywords, separated by commas. Empty: the target roles in your profile', maxLength: 300 });
  const find = h('button', { class: 'btn primary', type: 'button', disabled: busy }, 'Find jobs');
  find.onclick = async () => {
    setBusy(true, 'Looking at Tsenta, the job boards and Hacker News...');
    try {
      const out = await api.findJobs(words.value);
      const left = [out.skipped?.level ? `${out.skipped.level} at another level` : '', out.skipped?.place ? `${out.skipped.place} in other places` : ''].filter(Boolean);
      const failed = out.sources.filter((s) => s.error);
      said = `${out.added ? `${out.added} new job(s), best fit first` : 'No new jobs this time'} (${out.sources.map((s) => `${s.label} ${s.count}`).join(', ')}).${left.length ? ` Left out: ${left.join(', ')}.` : ''}${failed.length ? ` Could not read ${failed.map((s) => s.label).join(', ')}.` : ''}`;
      view = 'found';
      board = await api.jobBoard();
    } catch (err) {
      said = err.message;
    }
    setBusy(false);
  };
  words.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      find.click();
    }
  });
  return h('div', { class: 'jobs-search' },
    h('div', { class: 'jobs-row' }, words, find),
    h('p', { class: 'muted jobs-said', role: 'status' }, said || `Looks at ${board.sources.join(', ')}. Uses no AI and no tokens.`));
}

// ---------------------------------------------------------------- the jobs found

function jobRow(job) {
  const canTick = !job.done && job.how !== 'none';
  const box = h('input', { type: 'checkbox', checked: job.ticked && !job.done, disabled: !canTick || busy, ariaLabel: `Select ${job.role || job.title}` });
  box.onchange = async () => {
    try {
      await api.tickJob(job.key, box.checked);
      job.ticked = box.checked;
      renderFoot();
    } catch (err) {
      box.checked = !box.checked;
      toast(err.message, 'err');
    }
  };
  const actions = [];
  if (/^https?:\/\//i.test(job.url)) actions.push(h('a', { class: 'btn sm', href: job.url, target: '_blank', rel: 'noopener noreferrer', title: 'Open the posting in your browser' }, 'open ↗'));
  if (!job.done) {
    const mine = h('button', { class: 'btn sm', type: 'button', disabled: busy, title: 'You applied on the company\'s own site: mark it and add it to your applications' }, 'I applied');
    mine.onclick = async () => {
      mine.disabled = true;
      try {
        await api.markApplied(job.key);
        board = await api.jobBoard();
        render();
      } catch (err) {
        toast(err.message, 'err');
        mine.disabled = false;
      }
    };
    actions.push(mine);
  }
  const where = [job.company, job.where].filter(Boolean).join(' · ');
  return h('li', { class: `job-row${job.done ? ' done' : ''}` },
    h('label', { class: 'job-pick' }, box),
    h('div', { class: 'job-main' },
      h('div', { class: 'job-title' }, job.role || job.title),
      h('div', { class: 'muted job-meta' }, [where, job.source].filter(Boolean).join(' · ')),
      ...(job.fits.length ? [h('div', { class: 'job-fits' }, h('span', { class: 'muted' }, 'fits:'), ...job.fits.map((f) => h('span', { class: 'badge' }, f)))] : []),
      ...(job.note ? [h('div', { class: `job-note ${/^applied/.test(job.note) ? 'ok' : /^needs/.test(job.note) ? 'warn' : 'err'}` }, job.note)] : []),
      ...(!job.done && job.how === 'none' ? [h('div', { class: 'muted job-note' }, 'Apply from the post itself, then press I applied.')] : [])),
    h('div', { class: 'job-actions' }, ...actions));
}

function foundView() {
  if (!board.jobs.length) return h('p', { class: 'muted jobs-empty' }, 'No jobs yet. Press Find jobs: new ones are added every time, and none is shown twice.');
  const open = board.jobs.filter((j) => !j.done);
  const done = board.jobs.filter((j) => j.done);
  return h('div', null,
    open.length ? h('ul', { class: 'job-list' }, ...open.map(jobRow)) : h('p', { class: 'muted jobs-empty' }, 'Nothing new to look at. Press Find jobs for more.'),
    ...(done.length ? [h('details', { class: 'jobs-done' }, h('summary', null, `done (${done.length})`), h('ul', { class: 'job-list' }, ...done.map(jobRow)))] : []));
}

function renderFoot() {
  const foot = $('#jobs-foot');
  if (!foot) return;
  if (!board?.ready || view !== 'found') {
    foot.replaceChildren();
    foot.hidden = true;
    return;
  }
  foot.hidden = false;
  const picked = board.jobs.filter((j) => j.ticked && !j.done && j.how !== 'none');
  if (confirming && picked.length) {
    const yes = h('button', { class: 'btn primary', type: 'button' }, `Yes, apply to ${picked.length}`);
    const no = h('button', { class: 'btn', type: 'button' }, 'Cancel');
    no.onclick = () => {
      confirming = false;
      renderFoot();
    };
    yes.onclick = async () => {
      confirming = false;
      setBusy(true, `Applying to ${picked.length} job(s) through Tsenta...`);
      try {
        const out = await api.applyJobs(picked.map((j) => j.key));
        const ok = out.results.filter((r) => r.ok).length;
        const confirm = out.results.filter((r) => r.confirmUrl).length;
        said = `Applied to ${ok} of ${out.results.length}.${confirm ? ` ${confirm} need(s) your OK on Tsenta: the link is on the job.` : ''} Each job says what happened, and the ones that went through are in your applications.`;
        board = await api.jobBoard();
      } catch (err) {
        said = err.message;
      }
      setBusy(false);
    };
    foot.replaceChildren(h('div', { class: 'jobs-confirm' },
      h('strong', null, `Apply through Tsenta to these ${picked.length} job(s)?`),
      h('ol', null, ...picked.map((j) => h('li', null, `${j.role || j.title}${j.company ? ` - ${j.company}` : ''}`))),
      h('p', { class: 'muted' }, 'Each one uses one of your Tsenta applications, with your Tsenta resume and settings. A tailored resume waiting for your review stays yours to approve in Tsenta.'),
      h('div', { class: 'dialog-actions' }, h('span', { class: 'spacer' }), no, yes)));
    yes.focus();
    return;
  }
  confirming = false;
  const apply = h('button', { class: 'btn primary', type: 'button', disabled: busy || !picked.length || !board.tsenta }, picked.length ? `Apply to ${picked.length} selected` : 'Apply to selected');
  apply.onclick = () => {
    confirming = true;
    renderFoot();
  };
  const hint = !board.tsenta
    ? 'Tsenta applies for you from here (25 applications free). Without it: open a job, apply on its site, then press I applied.'
    : picked.length ? 'You will see the list before anything is sent.' : 'Tick the jobs you want to apply to.';
  const connect = h('button', { class: 'btn', type: 'button' }, 'Connect Tsenta');
  connect.onclick = () => {
    dialog().close();
    emit('connect', 'Tsenta');
  };
  foot.replaceChildren(h('span', { class: 'muted' }, hint), h('span', { class: 'spacer' }), ...(board.tsenta ? [] : [connect]), apply);
}

// ---------------------------------------------------------------- the applications

function applicationsView() {
  const { head, rows, statuses } = board.applications;
  if (!head.length) return h('p', { class: 'muted jobs-empty' }, 'No applications.md in this folder.');
  const statusCol = head.findIndex((c) => /^status$/i.test(c));
  const nextCol = head.findIndex((c) => /^next step$/i.test(c));
  const companyCol = head.findIndex((c) => /company/i.test(c));
  const dateCol = head.findIndex((c) => /^date/i.test(c));
  const save =async (row, column, value, control) => {
    control.disabled = true;
    try {
      await api.setApplication(row.i, row.cells[companyCol] ?? '', column, value);
      row.cells[column === 'Status' ? statusCol : nextCol] = value;
    } catch (err) {
      toast(err.message, 'err');
      await load();
    } finally {
      control.disabled = false;
    }
  };
  const cell = (row, text, c) => {
    if (c === statusCol) {
      const options = statuses.includes(text) || !text || text === '-' ? statuses : [text, ...statuses];
      const select = h('select', { class: 'select', ariaLabel: `Status of ${row.cells[companyCol] ?? 'this application'}` }, ...options.map((s) => h('option', { value: s, selected: s === text }, s)));
      select.onchange = () => save(row, 'Status', select.value, select);
      return h('td', null, select);
    }
    if (c === nextCol) {
      const input = h('input', { type: 'text', class: 'jobs-next', value: text === '-' ? '' : text, ariaLabel: `Next step for ${row.cells[companyCol] ?? 'this application'}`, maxLength: 120 });
      input.onchange = () => save(row, 'Next step', input.value, input);
      return h('td', null, input);
    }
    // [text](https://...), or a bare web address (agents often write the link that way).
    const link = /^\[([^\]]*)\]\((https?:[^)\s]+)\)$/.exec(text) ?? (/^https?:\/\/\S+$/i.test(text) ? [text, 'link', text] : null);
    if (link) return h('td', null, h('a', { href: link[2], target: '_blank', rel: 'noopener noreferrer' }, `${link[1] || 'link'} ↗`));
    return h('td', null, text.replace(/\*\*/g, ''));
  };
  const word = h('button', { class: 'btn sm', type: 'button', title: 'A Word file beside every resume and cover letter, and the Excel copy of this list. Saving does this by itself.' }, 'Make Word + Excel files');
  word.onclick = () => wordFiles();
  return h('div', null,
    rows.length
      ? h('div', { class: 'jobs-table-wrap' }, h('table', { class: 'jobs-table' },
        h('thead', null, h('tr', null, ...head.map((c) => h('th', null, c)))),
        // Newest first: by the Date column when there is one, else the last row added first.
        h('tbody', null, ...[...rows].reverse().sort((a, b) => (dateCol < 0 ? 0 : String(b.cells[dateCol] ?? '').localeCompare(String(a.cells[dateCol] ?? '')))).map((row) => h('tr', null, ...head.map((_, c) => cell(row, row.cells[c] ?? '', c)))))))
      : h('p', { class: 'muted jobs-empty' }, 'No applications yet. Apply to a job, or press I applied on one, and it shows up here.'),
    h('div', { class: 'dialog-actions' }, h('span', { class: 'muted' }, 'applications.xlsx in the folder is an Excel copy of this list, kept up to date by itself.'), h('span', { class: 'spacer' }), word));
}

// ---------------------------------------------------------------- the window

function render() {
  const root = body();
  if (!root) return;
  if (!board) {
    root.replaceChildren(h('p', { class: 'muted' }, said || 'Loading...'));
    renderFoot();
    return;
  }
  if (!board.ready) {
    root.replaceChildren(setup());
    renderFoot();
    return;
  }
  const open = board.jobs.filter((j) => !j.done).length;
  const tab = (id, label) => {
    const b = h('button', { class: `chip${view === id ? ' on' : ''}`, type: 'button', ariaPressed: String(view === id) }, label);
    b.onclick = () => {
      view = id;
      confirming = false;
      render();
    };
    return b;
  };
  root.replaceChildren(
    profileCard(board.profile),
    searchRow(),
    h('div', { class: 'jobs-tabs', role: 'group', ariaLabel: 'Show' }, tab('found', `jobs found (${open})`), tab('applications', `my applications (${board.applications.rows.length})`)),
    view === 'found' ? foundView() : applicationsView(),
  );
  renderFoot();
}

/** A Word file beside every resume and cover letter, and an Excel copy of the tracker (saving one makes its own; this does them all). */
export async function wordFiles() {
  try {
    const out = await api.wordFiles();
    const line = out.made.length ? `${out.made.length} file(s) made: ${out.made.slice(0, 4).join(', ')}${out.made.length > 4 ? ', ...' : ''}` : 'No resume.md, cover-letter.md or applications.md to turn into Word or Excel yet (the template resume is skipped until you put your name in it).';
    toast(line, out.made.length ? 'ok' : '');
    return line;
  } catch (err) {
    toast(err.message, 'err');
    return '';
  }
}

export function initJobs() {
  const d = dialog();
  $('#jobs-btn').onclick = () => openJobs();
  $('#jobs-close').onclick = () => d.close();
  d.addEventListener('click', (e) => e.target === d && d.close());
  d.addEventListener('close', () => {
    confirming = false;
  });
  // The files changed (a cook, the editor, a flow, this window): look again, unless the person is typing here.
  let timer = null;
  on('fs', (paths) => {
    if (!d.open || !(paths ?? []).some((p) => WATCHED.has(p))) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const typing = d.contains(document.activeElement) && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName);
      if (!typing && !busy) load();
    }, 400);
  });
  // A new folder is a new search.
  on('resync', () => {
    said = '';
    if (d.open) load();
  });
}
