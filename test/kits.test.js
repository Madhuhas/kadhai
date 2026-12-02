import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

import { createEngine } from '../src/core/engine.js';
import { KITS, kitList } from '../src/core/kits/index.js';
import { RESUME_VIEWER } from '../src/core/kits/resumeViewer.js';

const tmpDir = (name) => fs.mkdtemp(path.join(os.tmpdir(), `kadhai-${name}-`));

test('kits: the list carries no file contents or functions', () => {
  const [job] = kitList();
  assert.equal(job.id, 'job-hunt');
  assert.ok(job.files.includes('profile.md') && job.files.includes('resume.html'));
  assert.deepEqual(job.flows.map((f) => [f.name, f.enabled]), [['Tailor on save', true], ['Morning job alerts', false]]);
  assert.doesNotMatch(JSON.stringify(kitList()), /Never invent an employer/, 'no file bodies or instructions');
});

test('kits: the resume viewer renders the Markdown layout and escapes what it shows', async () => {
  const script = /<script>([\s\S]*)<\/script>/.exec(RESUME_VIEWER)[1];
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
