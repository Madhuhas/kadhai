import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { Updates, assetFor, compareVersions, installKind } from '../src/core/updates.js';
import { createEngine } from '../src/core/engine.js';
import { createApp } from '../src/http/app.js';
import { Host } from '../src/http/host.js';

const tmpDir = (name) => fs.mkdtemp(path.join(os.tmpdir(), `kadhai-${name}-`));

const ASSETS = [
  { name: 'Kadhai-Beta-Setup-1.0.0-beta.4.exe', browser_download_url: 'https://github.com/Madhuhas/kadhai/releases/download/v1.0.0-beta.4/a.exe', size: 1 },
  { name: 'Kadhai-Beta-1.0.0-beta.4-mac-arm64.dmg', browser_download_url: 'https://github.com/Madhuhas/kadhai/releases/download/v1.0.0-beta.4/b.dmg' },
  { name: 'Kadhai-Beta-1.0.0-beta.4-mac-x64.dmg', browser_download_url: 'https://github.com/Madhuhas/kadhai/releases/download/v1.0.0-beta.4/c.dmg' },
  { name: 'Kadhai-Beta-1.0.0-beta.4-linux-x86_64.AppImage', browser_download_url: 'https://github.com/Madhuhas/kadhai/releases/download/v1.0.0-beta.4/d.AppImage' },
  { name: 'Kadhai-Beta-1.0.0-beta.4-linux-amd64.deb', browser_download_url: 'https://github.com/Madhuhas/kadhai/releases/download/v1.0.0-beta.4/e.deb' },
];

const releases = (list) => async () => ({ ok: true, status: 200, json: async () => list });

test('updates: versions compare the semantic-version way', () => {
  assert.equal(compareVersions('1.0.0-beta.3', '1.0.0-beta.10'), -1);
  assert.equal(compareVersions('v1.0.0-beta.10', '1.0.0-beta.3'), 1);
  assert.equal(compareVersions('1.0.0-beta.3', '1.0.0-rc.1'), -1);
  assert.equal(compareVersions('1.0.0-rc.1', '1.0.0'), -1);
  assert.equal(compareVersions('1.0.0', '1.0.1'), -1);
  assert.equal(compareVersions('1.2.0', '1.10.0'), -1);
  assert.equal(compareVersions('1.0.0-beta', '1.0.0-beta.1'), -1);
  assert.equal(compareVersions('1.0.0-beta.3', 'v1.0.0-beta.3'), 0);
  assert.equal(compareVersions('nonsense', '1.0.0'), 0);
});

test('updates: the file that fits each computer', () => {
  assert.match(assetFor(ASSETS, 'win32', 'x64').name, /\.exe$/);
  assert.match(assetFor(ASSETS, 'darwin', 'arm64').name, /arm64\.dmg$/);
  assert.match(assetFor(ASSETS, 'darwin', 'x64').name, /x64\.dmg$/);
  assert.match(assetFor(ASSETS, 'linux', 'x64').name, /\.AppImage$/);
  assert.equal(assetFor(ASSETS, 'freebsd', 'x64'), null);
  assert.equal(assetFor([], 'win32', 'x64'), null);
});

test('updates: how a copy is updated', async () => {
  const dir = await tmpDir('upd');
  assert.equal(installKind({ desktop: true, root: dir }), 'desktop');
  assert.equal(installKind({ desktop: false, root: dir }), 'folder');
  await fs.mkdir(path.join(dir, '.git'));
  assert.equal(installKind({ desktop: false, root: dir }), 'git');
});

test('updates: a newer pre-release is found by a beta, drafts and junk are not', async () => {
  const list = [
    { tag_name: 'v1.0.0-beta.3', html_url: 'https://github.com/Madhuhas/kadhai/releases/tag/v1.0.0-beta.3', assets: [] },
    { tag_name: 'v1.0.0-beta.4', prerelease: true, name: 'Kadhai 1.0.0-beta.4', body: 'notes', html_url: 'https://github.com/Madhuhas/kadhai/releases/tag/v1.0.0-beta.4', assets: ASSETS, published_at: '2026-11-27T00:00:00Z' },
    { tag_name: 'v9.0.0', draft: true, assets: [] },
    { tag_name: 'nightly', assets: [] },
  ];
  const u = new Updates({ version: '1.0.0-beta.3', root: '/nowhere', fetch: releases(list), platform: 'darwin', arch: 'arm64', desktop: true });
  const r = await u.check();
  assert.equal(r.ok, true);
  assert.equal(r.latest, '1.0.0-beta.4');
  assert.equal(r.newer, true);
  assert.equal(r.install, 'desktop');
  assert.match(r.download.name, /mac-arm64\.dmg$/);
  assert.equal(r.notes, 'notes');

  // A stable copy ignores pre-releases.
  const stable = new Updates({ version: '1.0.0', root: '/nowhere', fetch: releases(list), desktop: false });
  const s = await stable.check();
  assert.equal(s.newer, false);
});

test('updates: up to date, cached for an hour, and failures are answers, not throws', async () => {
  let calls = 0;
  let clock = 0;
  const fetch = async () => {
    calls += 1;
    return { ok: true, status: 200, json: async () => [{ tag_name: 'v1.0.0-beta.3', assets: [] }] };
  };
  const u = new Updates({ version: '1.0.0-beta.3', root: '/nowhere', fetch, now: () => clock, desktop: false });
  assert.equal((await u.check()).newer, false);
  await u.check();
  assert.equal(calls, 1);
  clock += 2 * 60 * 60 * 1000;
  await u.check();
  assert.equal(calls, 2);
  await u.check({ force: true });
  assert.equal(calls, 3);

  const limited = new Updates({ version: '1.0.0-beta.3', root: '/nowhere', fetch: async () => ({ ok: false, status: 403 }), desktop: false });
  const r = await limited.check();
  assert.equal(r.ok, false);
  assert.match(r.error, /limiting/);
  const broken = new Updates({ version: '1.0.0-beta.3', root: '/nowhere', fetch: async () => { throw new Error('offline'); }, desktop: false });
  assert.equal((await broken.check()).ok, false);

  // An address that is not GitHub's is never handed to the page.
  const odd = new Updates({ version: '1.0.0-beta.3', root: '/nowhere', platform: 'win32', desktop: true, fetch: releases([{ tag_name: 'v1.0.0-beta.5', html_url: 'https://evil.example/x', assets: [{ name: 'x.exe', browser_download_url: 'https://evil.example/x.exe' }] }]) });
  const o = await odd.check();
  assert.equal(o.url, 'https://github.com/Madhuhas/kadhai/releases');
  assert.equal(o.download, null);
});

test('updates: served under /api/workspace/updates without asking GitHub when ask=0', async (t) => {
  const dir = await tmpDir('upd-http');
  const host = await new Host({
    createEngine,
    options: { workspaceDir: dir, mock: true, mcp: false, agentsFile: path.join(dir, 'agents.json'), keysFile: path.join(dir, 'keys.json') },
    settingsFile: path.join(dir, 'settings.json'),
  }).start();
  let asked = 0;
  host.updates = new Updates({ version: '1.0.0-beta.3', root: dir, desktop: false, fetch: async (...args) => (asked++, releases([{ tag_name: 'v1.0.0-beta.4', assets: [] }])(...args)) });
  const server = createApp(host).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(async () => {
    server.close();
    await host.engine.close();
  });
  const base = `http://127.0.0.1:${server.address().port}/api/workspace/updates`;
  const local = await (await fetch(`${base}?ask=0`)).json();
  assert.equal(local.current, '1.0.0-beta.3');
  assert.equal(asked, 0);
  const r = await (await fetch(base)).json();
  assert.equal(r.newer, true);
  assert.equal(asked, 1);
});
