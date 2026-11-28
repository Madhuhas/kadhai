// A smoke test of a built desktop app: start it, wait for its server, check that the dashboard,
// the update check and the real terminal (node-pty, a native module) work inside the package,
// then quit it. Used by the desktop build workflow on Windows, macOS and Linux:
//   node smoke.cjs <path to the app's executable> [wrapper...]
// It runs on its own port with its own data folder, so it never touches a real Kadhai.
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const [exe, ...wrapper] = process.argv.slice(2);
if (!exe || !fs.existsSync(exe)) {
  console.error(`No app at ${exe}`);
  process.exit(2);
}
const PORT = 4799;
const BASE = `http://127.0.0.1:${PORT}`;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'kadhai-smoke-'));
const env = { ...process.env, PORT: String(PORT), KADHAI_DATA: data, KADHAI_MCP: 'off' };
delete env.ELECTRON_RUN_AS_NODE;

const [cmd, ...args] = wrapper.length ? [...wrapper, exe] : [exe];
const app = spawn(cmd, args, { env, stdio: 'inherit', detached: process.platform !== 'win32' });
let exited = null;
app.on('exit', (code, signal) => (exited = code ?? signal));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(p, opts) {
  const res = await fetch(BASE + p, { ...opts, signal: AbortSignal.timeout(5000) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${p}: ${res.status} ${JSON.stringify(body)}`);
  return body;
}
const post = (p, body) => get(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

function stop() {
  if (exited !== null) return;
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-app.pid, 'SIGTERM');
  } catch {
    // already gone
  }
}

(async () => {
  const checks = [];
  const ok = (name, detail = '') => {
    checks.push(name);
    console.log(`ok   ${name}${detail ? `: ${detail}` : ''}`);
  };
  try {
    // SMOKE_WAIT: seconds to wait for the server (an Intel build under Rosetta starts slowly the first time).
    const wait = Number(process.env.SMOKE_WAIT) || 90;
    let about = null;
    for (const end = Date.now() + wait * 1000; Date.now() < end && exited === null; ) {
      try {
        about = await get('/api/about');
        break;
      } catch {
        await sleep(500);
      }
    }
    if (!about) throw new Error(exited !== null ? `the app exited (${exited}) before its server answered` : `the server did not answer in ${wait} s`);
    ok('server answers', `Kadhai ${about.version} on ${about.system}`);
    if (!about.desktop) throw new Error('the server does not know it runs in the desktop app');
    ok('started by the desktop app', `data in ${about.data}`);
    if (path.resolve(about.data) !== path.resolve(data)) throw new Error(`data folder is ${about.data}, expected ${data}`);

    const page = await fetch(`${BASE}/`, { signal: AbortSignal.timeout(5000) });
    const html = await page.text();
    if (!page.ok || !html.includes('settings-btn')) throw new Error('the dashboard page is missing or old');
    ok('dashboard served');

    const upd = await get('/api/workspace/updates?ask=0');
    if (upd.install !== 'desktop') throw new Error(`update check thinks this is a ${upd.install} install`);
    ok('update check', `${upd.platform}-${upd.arch}, ${upd.current}`);

    const pty = await get('/api/pty');
    if (!pty.available) throw new Error(`real terminal unavailable: ${pty.reason}`);
    const term = await post('/api/pty', { cols: 100, rows: 30 });
    const line = process.platform === 'win32' ? 'echo "kadhai-$(40+2)"\r' : 'echo "kadhai-$((40+2))"\r';
    await sleep(1500);
    await post(`/api/pty/${term.id}/input`, { data: line });
    let seen = '';
    for (let i = 0; i < 40 && !seen.includes('kadhai-42'); i++) {
      await sleep(250);
      seen = (await get(`/api/pty/${term.id}/replay`)).data ?? '';
    }
    if (!seen.includes('kadhai-42')) throw new Error(`the terminal did not run the command. It printed:\n${seen.slice(-800)}`);
    ok('real terminal (node-pty)', pty.shell);
    await get(`/api/pty/${term.id}`, { method: 'DELETE' });

    const state = await get('/api/state');
    if (!Array.isArray(state.agents) && typeof state.agents !== 'object') throw new Error('no crew in the state');
    ok('crew loaded');
    console.log(`\nAll ${checks.length} checks passed.`);
    stop();
    process.exit(0);
  } catch (err) {
    console.error(`FAIL ${err.message}`);
    const log = path.join(data, 'desktop-server.log');
    if (fs.existsSync(log)) console.error(`--- server log ---\n${fs.readFileSync(log, 'utf8').slice(-4000)}`);
    stop();
    process.exit(1);
  }
})();
