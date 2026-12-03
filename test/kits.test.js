import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

import { createEngine } from '../src/core/engine.js';
import { KITS, kitList, repairKits } from '../src/core/kits/index.js';
import { AD_PASTED, AD_PASTED_V1 } from '../src/core/kits/jobHunt.js';
import { test as condition } from '../src/core/flowData.js';

test('Tailor on save starts for an ad pasted below the line, as jd.md asks, and not for the template', async (t) => {
  const template = KITS[0].files['jd.md'];
  const pasted = (ad) => AD_PASTED.some((c) => condition(c, { node: () => ad }));
  assert.equal(pasted(template), false, 'the template alone costs no tokens');
  assert.equal(pasted(`${template.replace('Company:', 'Company: Northwind')}\n`), false, 'filling the header is not an ad');
  assert.equal(pasted(`${template}\nData Analyst (Remote)\nWe need SQL.\n`), true, 'pasted below the line: what the file says to do');
  assert.equal(pasted('Company: Northwind\nRole: Analyst\n\nData Analyst (Remote)'), true, 'the template replaced altogether');
  // What a real save found: the first version's filter stopped exactly that paste.
  assert.equal(AD_PASTED_V1.some((c) => condition(c, { node: () => `${template}\nData Analyst` })), false);

  // A folder set up with the first version gets its flow put right on start; an edited one is left alone.
  const dir = await tmpDir('kit-repair');
  const engine = await createEngine({ workspaceDir: path.join(dir, 'ws'), agentsFile: path.join(dir, 'agents.json'), flowsFile: path.join(dir, 'flows.json'), mock: true, mcp: false, limits: { execMode: 'off' } });
  t.after(() => engine.close());
  await engine.kits.apply('job-hunt');
  const tailor = () => engine.flows.list().find((f) => f.name === 'Tailor on save');
  const old = tailor();
  const back = old.nodes.map((n) => (n.name === 'Ad pasted?' ? { ...n, config: { ...n.config, conditions: AD_PASTED_V1, combine: 'and' } } : n));
  await engine.flows.save({ name: old.name, description: old.description, tags: old.tags, onFail: old.onFail, nodes: back, edges: old.edges }, old.id);
  assert.deepEqual(await repairKits(engine.flows), ['Tailor on save']);
  const filter = tailor().nodes.find((n) => n.name === 'Ad pasted?');
  assert.equal(filter.config.combine, 'or');
  assert.deepEqual(filter.config.conditions.map((c) => c.op), ['matches', 'not_contains']);
  assert.equal(tailor().enabled, true, 'still switched on');
  assert.deepEqual(await repairKits(engine.flows), [], 'once only');
});
import { RESUME_VIEWER } from '../src/core/kits/resumeViewer.js';
import { Toolbox } from '../src/core/connectors/google.js';
import { keywordsFrom, profileFrom, misfit, skillsIn } from '../src/core/jobs.js';
import { escapeCell, tableRows } from '../src/core/xlsx.js';

test('a tracker cell reads back as written: bars, backslashes, and a path left alone', () => {
  const texts = ['Foo | Bar', 'ends with \\', 'C:\\jobs\\cv.md', 'a \\| b', '\\\\', ''];
  const line = `| ${texts.map(escapeCell).join(' | ')} |`;
  assert.deepEqual(tableRows(line)[0], texts);
  // Written by hand: a lone backslash stays, an escaped bar is one cell.
  assert.deepEqual(tableRows('| C:\\path | a \\| b | |')[0], ['C:\\path', 'a | b', '']);
  assert.deepEqual(tableRows('| a | b |\n|---|---|\n| 1 | 2 |'), [['a', 'b'], ['1', '2']]);
});

test('the Excel copy links a bare web address as well as [link](...), as agents write both', async () => {
  const { tableToXlsx } = await import('../src/core/xlsx.js');
  const { inflateRawSync } = await import('node:zlib');
  const bytes = tableToXlsx('| Company | Link |\n|---|---|\n| A | https://example.com/a |\n| B | [link](https://example.com/b) |\n| C | not a link |\n');
  // Find the sheet in the zip by its name and inflate it.
  const at = bytes.indexOf(Buffer.from('xl/worksheets/sheet1.xml'));
  const size = bytes.readUInt32LE(at - 12);
  const sheet = inflateRawSync(bytes.subarray(at + 24, at + 24 + size)).toString();
  assert.match(sheet, /HYPERLINK\(&quot;https:\/\/example\.com\/a&quot;,&quot;link&quot;\)/);
  assert.match(sheet, /HYPERLINK\(&quot;https:\/\/example\.com\/b&quot;,&quot;link&quot;\)/);
  assert.doesNotMatch(sheet, /HYPERLINK\([^)]*not a link/);
});

const tmpDir = (name) => fs.mkdtemp(path.join(os.tmpdir(), `kadhai-${name}-`));

test('kits: the list carries no file contents or functions', () => {
  const [job] = kitList();
  assert.equal(job.id, 'job-hunt');
  assert.ok(job.files.includes('profile.md') && job.files.includes('resume.html'));
  assert.deepEqual(job.flows.map((f) => [f.name, f.enabled]), [['Tailor on save', true], ['Morning job alerts', false]]);
  assert.doesNotMatch(JSON.stringify(kitList()), /Never invent an employer/, 'no file bodies or instructions');
});

test('kits: the resume viewer renders the Markdown layout and escapes what it shows', async () => {
  const script = /<script>([\s\S]*)<\/script>/i.exec(RESUME_VIEWER)[1];
  assert.doesNotMatch(RESUME_VIEWER, /https?:\/\//, 'loads nothing from another host');
  const els = {};
  const el = (id) => (els[id] ??= { id, value: '', innerHTML: '' });
  const asked = [];
  const md = '# Ada <script>x()</script>\nLondon | [Site](https://ada.example) | [bad](javascript:alert(1))\n## Experience\n### Engineer, Acme | 2020 - 2024\n- Built **fast** things\n';
  const sandbox = {
    document: { getElementById: el, title: '' },
    location: { search: '?f=output/Acme_Eng_2026-12-02/resume.md', protocol: 'http:' },
    history: { replaceState() {} },
    URLSearchParams,
    encodeURI,
    encodeURIComponent,
    print() {},
    fetch: async (url) => (asked.push(url), { ok: true, text: async () => md }),
  };
  vm.runInNewContext(script, sandbox);
  await new Promise((r) => setTimeout(r, 20));
  const html = els.page.innerHTML;
  assert.deepEqual(asked, ['output/Acme_Eng_2026-12-02/resume.md']);
  assert.match(html, /<h1>Ada &lt;script&gt;x\(\)&lt;\/script&gt;<\/h1>/, 'text is escaped');
  assert.match(html, /<a href="https:\/\/ada\.example">Site<\/a>/);
  assert.doesNotMatch(html, /href="javascript/, 'only http(s) and mailto links');
  assert.match(html, /<h3><b>Engineer, Acme<\/b><span>2020 - 2024<\/span><\/h3>/);
  assert.match(html, /<li>Built <strong>fast<\/strong> things<\/li>/);

  // Only a .md file of this folder is fetched.
  for (const bad of ['../secret.md', 'https://evil.example/x.md', '.env']) {
    asked.length = 0;
    sandbox.location.search = `?f=${encodeURIComponent(bad)}`;
    vm.runInNewContext(script, sandbox);
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(asked, [], bad);
  }
});

test('kits: job hunt sets up files, an agent and two flows, adds only, and spends no tokens on the template', async (t) => {
  const dir = await tmpDir('kit');
  const work = path.join(dir, 'work');
  await fs.mkdir(work);
  await fs.writeFile(path.join(work, 'README.md'), 'my own readme\n');
  const engine = await createEngine({ workspaceDir: work, agentsFile: path.join(dir, 'agents.json'), flowsFile: path.join(dir, 'flows.json'), mock: true, mcp: false, limits: { execMode: 'off' } });
  t.after(() => engine.close());

  const out = await engine.kits.apply('job-hunt');
  assert.equal(await fs.readFile(path.join(work, 'README.md'), 'utf8'), 'my own readme\n', 'an existing file is never overwritten');
  assert.ok(out.kept.some((k) => k.what === 'README.md'));
  for (const file of ['rules.md', 'profile.md', 'resume.md', 'resume.html', 'jd.md', 'applications.md']) {
    assert.ok(out.added.includes(file), file);
    await fs.access(path.join(work, file));
  }

  const coach = [...engine.crew.agents.values()].find((a) => a.name === 'Career coach');
  assert.ok(coach, 'the Career coach is hired');
  assert.deepEqual(engine.crew.settings()[coach.id]?.skills, KITS[0].agent.skills);

  const list = engine.flows.list();
  const tailor = list.find((f) => f.name === 'Tailor on save');
  const alerts = list.find((f) => f.name === 'Morning job alerts');
  assert.equal(tailor.enabled, true);
  assert.equal(alerts.enabled, false, 'job alerts wait until the profile is filled in');
  assert.equal(tailor.nodes.find((n) => n.type === 'agent').config.agent, coach.id, 'the tailoring is pinned to the coach');

  // jd.md still holds the template: the flow stops at its filter, before any model call.
  engine.flows.runNow(tailor.id);
  let flow;
  for (let i = 0; i < 500; i++) {
    flow = engine.flows.list().find((f) => f.id === tailor.id);
    if (!flow.running && flow.lastRun) break;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(flow.lastRun.nodes.ad.status, 'ok');
  assert.ok(!('a' in flow.lastRun.nodes), JSON.stringify(flow.lastRun.nodes));
  assert.equal(engine.orchestrator.busy, false);

  // A second time adds nothing.
  const again = await engine.kits.apply('job-hunt');
  assert.deepEqual(again.added, []);
  assert.equal(engine.flows.list().length, 2);
  assert.equal([...engine.crew.agents.values()].filter((a) => a.name === 'Career coach').length, 1);

  await assert.rejects(engine.kits.apply('nope'), /No such project kit/);
});

// ------------------------------------------------------------- find jobs, apply to the ticked ones

const rss = (items) => `<?xml version="1.0"?><rss><channel>${items.map(([title, link]) => `<item><title>${title}</title><link>${link}</link><guid>${link}</guid><description>We need an engineer</description></item>`).join('')}</channel></rss>`;

function jobFetch() {
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    const ok = (body, type) => ({ ok: true, status: 200, headers: new Headers({ 'content-type': type }), text: async () => body });
    if (url.includes('weworkremotely')) return ok(rss([['Acme: Senior React Developer', 'https://weworkremotely.com/remote-jobs/acme-react'], ['Acme: Account Executive', 'https://weworkremotely.com/remote-jobs/acme-ae']]), 'application/rss+xml');
    if (url.startsWith('https://himalayas.app/jobs/api/search?q=')) {
      return ok(JSON.stringify({ totalCount: 2, jobs: [
        { title: 'React Engineer', companyName: 'Hooli', locationRestrictions: [], guid: 'https://himalayas.app/companies/hooli/jobs/react-engineer', applicationLink: 'https://himalayas.app/companies/hooli/jobs/react-engineer?utm_source=api', excerpt: 'We need an engineer' },
        { title: 'Data Analyst', companyName: 'Hooli', locationRestrictions: [], guid: 'https://himalayas.app/companies/hooli/jobs/data-analyst', applicationLink: 'https://himalayas.app/companies/hooli/jobs/data-analyst' },
      ] }), 'application/json');
    }
    if (url.includes('jobicy')) return { ok: false, status: 503, headers: new Headers(), text: async () => 'down' };
    if (url.includes('search_by_date')) return ok(JSON.stringify({ hits: [{ objectID: '900', title: 'Ask HN: Who is hiring? (December 2026)' }] }), 'application/json');
    if (url.includes('story_900')) {
      return ok(JSON.stringify({ hits: [
        { objectID: '901', parent_id: 900, comment_text: 'Initech | <a href="https:&#x2F;&#x2F;initech.example">https://initech.example</a> | React Developer | Remote (EU)<p>We build things' },
        { objectID: '902', parent_id: 901, comment_text: 'a reply about react' },
      ] }), 'application/json');
    }
    throw new Error(`unexpected ${url}`);
  };
  return { fetch, asked };
}

function fakeTsenta({ answer } = {}) {
  const calls = [];
  const tools = ['get-job-recommendations', 'apply-to-job', 'fetch-job-description'].map((t) => ({ name: `tsenta__${t}`, description: t, params: [] }));
  return {
    calls,
    tools: () => tools,
    call: async (name, args) => {
      calls.push([name, args]);
      if (name === 'tsenta__get-job-recommendations') return JSON.stringify({ jobs: [{ id: 'j1', title: 'Frontend Engineer', companyName: 'Globex', url: 'https://globex.example/j1', workplaceType: 'REMOTE', matchScore: 91.4, isSupportedAts: true }] });
      if (name === 'tsenta__fetch-job-description') return 'The job: React, remote.';
      return answer ? answer(args) : JSON.stringify({ results: [{ success: true, status: 'OPTIMIZING_RESUME' }] });
    },
  };
}

async function jobsEngine(t, tsenta) {
  const dir = await tmpDir('jobs');
  const { fetch, asked } = jobFetch();
  const engine = await createEngine({ workspaceDir: path.join(dir, 'ws'), mock: true, mcp: false, agentsFile: path.join(dir, 'agents.json'), fetch, now: () => new Date(2026, 11, 2, 9) });
  t.after(() => engine.close());
  if (tsenta) engine.orchestrator.mcp = new Toolbox([tsenta]);
  return { engine, asked };
}

test('find jobs: every source into jobs/found.md, matched on the keywords, each job once, no model', async (t) => {
  const tsenta = fakeTsenta();
  const { engine, asked } = await jobsEngine(t, tsenta);
  assert.deepEqual(keywordsFrom('', '# Profile\n\n## Target roles\n<!-- what you want -->\n- React developer\n- frontend\n\n## Experience\n- x'), ['react developer', 'frontend'], 'from profile.md when none are given');
  assert.deepEqual(keywordsFrom('React, react | Go', ''), ['react', 'go']);
  const first = await engine.jobs.find({ keywords: 'react' });
  assert.deepEqual(first.sources.map((s) => [s.label, s.count, Boolean(s.error)]), [['Tsenta', 1, false], ['We Work Remotely', 1, false], ['Jobicy', 0, true], ['Himalayas', 1, false], ['Hacker News: Who is hiring', 1, false]]);
  assert.ok(asked.some((u) => u === 'https://jobicy.com/api/jobs?count=50&tag=react'), 'Jobicy is searched for the roles');
  assert.ok(asked.some((u) => u === 'https://himalayas.app/jobs/api/search?q=react&sort=recent'), 'so is Himalayas');
  assert.deepEqual(tsenta.calls.at(-1), ['tsenta__get-job-recommendations', { limit: 15, datePosted: '7d', search: 'react' }]);
  const text = (await engine.workspace.readFile('jobs/found.md')).content;
  assert.match(text, /^# Jobs found/);
  assert.match(text, /- \[ \] \*\*Frontend Engineer\*\* - Globex \| REMOTE \| Tsenta 91% match \[link\]\(https:\/\/globex.example\/j1\) `job:tsenta:j1`/);
  assert.match(text, /\*\*Senior React Developer\*\* - Acme \| Remote \| We Work Remotely/);
  assert.doesNotMatch(text, /Account Executive/, 'matched on the title, not the posting text');
  assert.match(text, /\*\*React Developer\*\* - Initech \| Remote \(EU\) \| HN Who is hiring \[link\]\(https:\/\/news.ycombinator.com\/item\?id=901\)/, 'the link field is skipped');
  assert.doesNotMatch(text, /902/, 'replies are not postings');
  // A second look adds nothing it already listed.
  assert.equal((await engine.jobs.find({ keywords: 'react' })).added, 0);
  assert.ok(asked.every((u) => u.startsWith('https://')));
});

test('find jobs follows profile.md: level, place and skills, read afresh on every search', async (t) => {
  const me = profileFrom(`# Profile

## Contact
Location (and remote / relocation): Hyderabad, India; remote ok

## Target roles
- Junior React Developer

## Skills
**Languages:** JavaScript, TypeScript, Go
**Tools:** React, Node.js, C++
`);
  assert.deepEqual(me.roles, ['junior react developer']);
  assert.deepEqual(me.skills, ['JavaScript', 'TypeScript', 'Go', 'React', 'Node.js', 'C++']);
  assert.deepEqual(me.places, ['Hyderabad', 'India']);
  assert.equal(me.remote, true);
  const lisbon = profileFrom('Location: Lisbon, Portugal (remote welcome)\n');
  assert.deepEqual(lisbon.places, ['Lisbon', 'Portugal']);
  assert.equal(lisbon.remote, true);
  assert.equal(me.level, 'junior');
  assert.equal(misfit({ title: 'Senior React Developer', where: 'Remote' }, me), 'level');
  assert.equal(misfit({ title: 'React Developer', where: 'Berlin, Germany' }, me), 'place');
  assert.equal(misfit({ title: 'React Developer', where: 'Hyderabad' }, me), '');
  // Remote, but only from somewhere else: someone in India cannot take it.
  assert.equal(misfit({ title: 'React Developer', where: 'Remote (EU)' }, me), 'place');
  assert.equal(misfit({ title: 'React Developer', where: 'REMOTE (US), Full-time' }, me), 'place');
  assert.equal(misfit({ title: 'React Developer', where: 'Remote (APAC)' }, me), '');
  assert.equal(misfit({ title: 'React Developer', where: 'Remote, worldwide' }, me), '');
  assert.equal(misfit({ title: 'React Developer', where: 'Remote (Mars Colony)' }, me), '', 'a place Kadhai does not know never hides a job');
  assert.equal(misfit({ title: 'React Developer', where: 'Remote (India, United States)', restrictions: ['India', 'United States'] }, me), '');
  assert.equal(misfit({ title: 'React Developer', where: 'Remote (Andorra)', restrictions: ['Andorra'] }, me), 'place', "Himalayas' list is the whole list");
  assert.equal(misfit({ title: 'React Developer', where: 'Remote (USA)' }, { ...me, places: ['Austin', 'USA'] }), '');
  assert.equal(misfit({ title: 'React Developer', where: 'Remote (EU)' }, { ...me, places: ['Austin'] }), '', 'no country named: nothing is judged');
  assert.equal(misfit({ title: 'React Developer', where: 'Berlin' }, { ...me, anywhere: true }), '', 'someone who would relocate sees every place');
  assert.deepEqual(skillsIn(me, 'Good React and C++ work, no Golang'), ['React', 'C++'], 'skills match as words');

  const { engine } = await jobsEngine(t, null);
  await engine.workspace.writeFile('profile.md', '## Target roles\n- Junior React Developer\n\n## Skills\nReact, TypeScript\n', { owner: 'test' });
  const out = await engine.jobs.find();
  assert.deepEqual(out.skipped, { level: 1, place: 0 }, 'the senior post is left out');
  assert.equal(out.profile.level, 'junior');
  let text = (await engine.workspace.readFile('jobs/found.md')).content;
  assert.doesNotMatch(text, /Senior React Developer/);
  assert.match(text, /\*\*React Engineer\*\*.*\| fits: React \|/, 'a junior role finds plain "React" titles');
  // The person changes their profile: the next search follows it, and the post left out last time comes in.
  await engine.workspace.writeFile('profile.md', '## Target roles\n- React Developer\n', { owner: 'test' });
  assert.equal((await engine.jobs.find()).added, 1);
  text = (await engine.workspace.readFile('jobs/found.md')).content;
  assert.match(text, /Senior React Developer/);
});

test('apply to ticked: only what is ticked and was agreed to, once each, and the file says what happened', async (t) => {
  const tsenta = fakeTsenta({
    answer: (args) => (args.jobId === 'j1' ? JSON.stringify({ results: [{ success: true, status: 'OPTIMIZING_RESUME' }] }) : JSON.stringify({ results: [{ success: false, error: 'posting closed' }] })),
  });
  const { engine } = await jobsEngine(t, tsenta);
  await engine.jobs.find({ keywords: 'react' });
  await engine.workspace.writeFile('applications.md', '# Applications\n\n| Date | Company | Role | Link | Status | Next step |\n|---|---|---|---|---|---|\n', { owner: 'test' });
  const before = (await engine.workspace.readFile('jobs/found.md')).content;
  // The person ticks three: the Tsenta job, the feed job and the HN post.
  const ticked = before.replace(/- \[ \] (.*job:(tsenta:j1|wwr:|hn:901))/g, '- [x] $1');
  await engine.workspace.writeFile('jobs/found.md', ticked, { owner: 'test' });
  const shown = await engine.jobs.ticked();
  assert.deepEqual(shown.map((j) => j.how), ['tsenta', 'link', 'none']);

  // Agreed to two of them, plus a key that is not ticked at all: only the ticked, agreed ones are applied.
  const himalayas = /`job:(himalayas:[0-9a-f]+)`/.exec(before)[1];
  tsenta.calls.length = 0;
  const out = await engine.jobs.apply([shown[0].key, shown[1].key, shown[2].key, himalayas]);
  assert.deepEqual(out.results.map((r) => [r.ok, r.note]), [
    [true, 'applied 2026-12-02 (OPTIMIZING_RESUME)'],
    [false, 'not applied: posting closed'],
    [false, 'not applied: apply from the post (the company says how)'],
  ]);
  assert.deepEqual(tsenta.calls.map(([name, args]) => [name, args.jobId ?? args.url, Boolean(args.jobDescription)]), [
    ['tsenta__apply-to-job', 'j1', false],
    ['tsenta__fetch-job-description', 'https://weworkremotely.com/remote-jobs/acme-react', false],
    ['tsenta__apply-to-job', 'https://weworkremotely.com/remote-jobs/acme-react', true],
  ]);
  assert.ok(!tsenta.calls.some(([name]) => /approve/.test(name)), 'Kadhai never approves an application');
  const after = (await engine.workspace.readFile('jobs/found.md')).content;
  assert.match(after, /`job:tsenta:j1` -> applied 2026-12-02 \(OPTIMIZING_RESUME\)/);
  assert.match(after, /himalayas.*`job:himalayas:[0-9a-f]+`$/m, 'the unticked one is untouched');
  const tracker = (await engine.workspace.readFile('applications.md')).content.trim().split('\n');
  assert.equal(tracker.at(-1), '| 2026-12-02 | Globex | Frontend Engineer | [link](https://globex.example/j1) | applied via Tsenta (OPTIMIZING_RESUME) | wait for a reply |', 'the tracker gets a row for the one that went through');
  assert.equal(tracker.length, 5, 'one row only: the others did not go through');
  // Nothing is applied to twice.
  assert.deepEqual(await engine.jobs.ticked(), []);
  await assert.rejects(engine.jobs.apply([shown[0].key]), /None of those jobs is still ticked/);
});

test('apply to ticked: out of applications stops the rest, a confirmation link is passed on, and no Tsenta means no applying', async (t) => {
  let n = 0;
  const tsenta = fakeTsenta({
    answer: () => (++n === 1 ? JSON.stringify({ status: 'needs_confirmation', confirmUrl: 'https://tsenta.com/confirm/abc' }) : JSON.stringify({ results: [{ success: false, error: 'out of applications: this account has none left' }] })),
  });
  const { engine } = await jobsEngine(t, tsenta);
  await engine.jobs.find({ keywords: 'react' });
  const text = (await engine.workspace.readFile('jobs/found.md')).content.replace(/- \[ \] /g, '- [x] ');
  await engine.workspace.writeFile('jobs/found.md', text, { owner: 'test' });
  const keys = (await engine.jobs.ticked()).filter((j) => j.how !== 'none').map((j) => j.key);
  const out = await engine.jobs.apply(keys);
  assert.equal(out.results[0].confirmUrl, 'https://tsenta.com/confirm/abc');
  assert.match(out.results[1].note, /out of applications/);
  assert.ok(out.results.slice(2).every((r) => r.stopped), 'the rest are not tried');
  assert.equal((await engine.jobs.ticked()).filter((j) => j.how !== 'none').length, keys.length - 2, 'stopped ones stay ticked for later');

  engine.orchestrator.mcp = new Toolbox([]);
  await assert.rejects(engine.jobs.apply(keys), /Connect Tsenta first/);
  assert.equal(engine.jobs.status().tsenta, false);
});

// ------------------------------------------------------------- Word files beside resumes and cover letters

test('word files: a saved resume or cover letter gets a .docx beside it, named for the person, only in a Job hunt folder', async (t) => {
  const dir = await tmpDir('word');
  const engine = await createEngine({ workspaceDir: path.join(dir, 'ws'), mock: true, mcp: false, agentsFile: path.join(dir, 'agents.json'), wordDelayMs: 20 });
  t.after(() => engine.close());
  const ws = engine.workspace;
  const settle = () => new Promise((r) => setTimeout(r, 150));
  const resume = '# Asha Rao\nHyderabad | asha@example.com | [GitHub](https://github.com/example)\n\n## Experience\n### Frontend Developer, Acme | Jan 2024 - Present\n- Built a <dashboard> & more.\n';

  // Not a Job hunt folder (no resume.html): nothing appears.
  await ws.writeFile('resume.md', resume, { owner: 'test' });
  await settle();
  assert.equal(await ws.exists('Asha_Rao_Resume.docx'), false);

  await ws.writeFile('resume.html', '<!DOCTYPE html>', { owner: 'kit:job-hunt' });
  await ws.writeFile('output/Acme_Dev_2026-12-02/resume.md', resume, { owner: 'commis' });
  await ws.writeFile('output/Acme_Dev_2026-12-02/cover-letter.md', 'Dear team,\n\nI would like to join Acme.\n', { owner: 'commis' });
  await settle();
  const bytes = await fs.readFile(path.join(dir, 'ws', 'output/Acme_Dev_2026-12-02/Asha_Rao_Resume.docx'));
  const { readDocument } = await import('../src/core/fileText.js');
  const text = readDocument('r.docx', bytes).text;
  assert.match(text, /^Asha Rao\nHyderabad \| asha@example.com \| GitHub\nExperience\nFrontend Developer, Acme\tJan 2024 - Present\nBuilt a <dashboard> & more\.$/, 'every line, in order, escaped');
  assert.match(bytes.toString('latin1'), /^PK/);
  assert.match(readDocument('c.docx', await fs.readFile(path.join(dir, 'ws', 'output/Acme_Dev_2026-12-02/Asha_Rao_Cover_Letter.docx'))).text, /I would like to join Acme/, 'the letter takes the name from the resume beside it');

  // The kit's template resume is skipped until the person puts their name in it; the button does every file.
  await ws.writeFile('templ/resume.md', '# Your Name\n', { owner: 'test' });
  const { made } = await engine.jobs.wordFiles();
  assert.deepEqual(made.sort(), ['Asha_Rao_Resume.docx', 'output/Acme_Dev_2026-12-02/Asha_Rao_Cover_Letter.docx', 'output/Acme_Dev_2026-12-02/Asha_Rao_Resume.docx']);

  // The tracker gets an Excel copy that follows it: bold header, links kept, text exactly as written.
  await ws.writeFile('applications.md', '# Applications\n\n| Date | Company | Role | Link | Status |\n|---|---|---|---|---|\n| 2026-12-02 | Acme & Sons | **React** Dev | [link](https://acme.example/j?a=1&b=2) | applied |\n', { owner: 'commis' });
  await settle();
  const sheet = readDocument('a.xlsx', await fs.readFile(path.join(dir, 'ws', 'applications.xlsx'))).text;
  assert.equal(sheet, '--- sheet: Applications ---\nDate\tCompany\tRole\tLink\tStatus\n2026-12-02\tAcme & Sons\tReact Dev\tlink\tapplied');
});

test('jobs window: one look at everything, ticking, "I applied" and the tracker status, all kept in the files', async (t) => {
  const { engine } = await jobsEngine(t, null);
  const jobs = engine.jobs;
  let board = await jobs.board();
  assert.equal(board.ready, false, 'not a Job hunt folder yet');
  assert.equal(board.profile.exists, false);
  await engine.workspace.writeFile('resume.html', '<!DOCTYPE html>', { owner: 'test' });
  await engine.workspace.writeFile('profile.md', '## Skills\nReact\n', { owner: 'test' });
  await engine.workspace.writeFile('applications.md', '# Applications\n\n| Date | Company | Role | Link | Status | Next step |\n|---|---|---|---|---|---|\n| 2026-11-30 | Initrode | Dev | - | applied | - |\n', { owner: 'test' });
  await jobs.find({ keywords: 'react' });
  board = await jobs.board();
  assert.equal(board.ready, true);
  assert.deepEqual([board.profile.hasTargets, board.profile.hasLocation, board.profile.skills], [false, false, 1], 'the window can say what the profile lacks');
  const feed = board.jobs.find((j) => j.key.startsWith('wwr:'));
  assert.deepEqual([feed.where, feed.source, feed.fits, feed.how, feed.found], ['Remote', 'We Work Remotely', ['React'], 'link', '2026-12-02']);
  const hn = board.jobs.find((j) => j.key.startsWith('hn:'));
  assert.equal(hn.how, 'none');

  await jobs.tick(feed.key, true);
  assert.equal((await jobs.ticked()).map((j) => j.key).join(), feed.key);
  await jobs.tick(feed.key, false);
  assert.deepEqual(await jobs.ticked(), []);

  // Applied on the company's own site: the line says so and the tracker gets a row.
  await jobs.markApplied(hn.key);
  board = await jobs.board();
  assert.equal(board.jobs.find((j) => j.key === hn.key).note, 'applied 2026-12-02 (by you)');
  assert.deepEqual(board.applications.rows.at(-1).cells, ['2026-12-02', 'Initech', 'React Developer', '[link](https://news.ycombinator.com/item?id=901)', 'applied', 'wait for a reply']);
  await assert.rejects(jobs.markApplied(hn.key), /already says/);

  await jobs.setApplication(0, { company: 'Initrode', column: 'Status', value: 'interview' });
  board = await jobs.board();
  assert.equal(board.applications.rows[0].cells[4], 'interview');
  await assert.rejects(jobs.setApplication(0, { company: 'Someone else', column: 'Status', value: 'offer' }), /changed meanwhile/);
  assert.ok(board.applications.statuses.includes('offer'));
});

test('jobs window: the Excel copy follows its own changes, a bar inside a cell survives, and only web links count', async (t) => {
  const dir = await tmpDir('jobs-audit');
  const engine = await createEngine({ workspaceDir: path.join(dir, 'ws'), mock: true, mcp: false, agentsFile: path.join(dir, 'agents.json'), wordDelayMs: 20, now: () => new Date(2026, 11, 3, 9) });
  t.after(() => engine.close());
  const ws = engine.workspace;
  const settle = () => new Promise((r) => setTimeout(r, 150));
  const { readDocument } = await import('../src/core/fileText.js');
  await ws.writeFile('resume.html', '<!DOCTYPE html>', { owner: 'test' });
  await ws.writeFile('applications.md', '| Date | Company | Role | Link | Status | Next step |\n|---|---|---|---|---|---|\n| 2026-12-01 | Foo \\| Bar Ltd | Dev | - | applied | - |\n', { owner: 'test' });
  await settle();
  await engine.jobs.setApplication(0, { company: 'Foo | Bar Ltd', column: 'Status', value: 'interview' });
  await settle();
  const md = (await ws.readFile('applications.md')).content;
  assert.match(md, /\| 2026-12-01 \| Foo \\\| Bar Ltd \| Dev \| - \| interview \| - \|/, 'the escaped bar is escaped again');
  const sheet = readDocument('a.xlsx', await fs.readFile(path.join(dir, 'ws', 'applications.xlsx'))).text;
  assert.match(sheet, /Foo \| Bar Ltd\tDev\t-\tinterview/, 'the copy follows a change made by the jobs window itself');

  // A link that is not a web address is not a link, whoever wrote the file.
  await ws.writeFile('jobs/found.md', '## 2026-12-03\n\n- [ ] **X** - Y | Remote | Feed [link](javascript:alert(1)) `job:wwr:x1`\n', { owner: 'commis' });
  const [job] = (await engine.jobs.board()).jobs;
  assert.equal(job.url, '');
  assert.equal(job.how, 'none');
});
