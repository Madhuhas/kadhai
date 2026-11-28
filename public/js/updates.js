import { $, h, toast, prefs } from './util.js';
import { api } from './api.js';

/**
 * Updates, in the Settings window: which version this is, whether GitHub has a newer one, and how
 * this copy is updated. The server asks GitHub (GET /api/workspace/updates); nothing is downloaded
 * or installed by Kadhai. Nothing is asked unless the user presses Check now or switches the
 * once-a-day check on (off by default: Kadhai contacts nothing the user did not ask for, which the
 * code signing policy promises). The taskbar's settings button shows "new" while one is waiting.
 */

const DAY = 24 * 60 * 60 * 1000;
let last = null; // the last answer

const HOW = {
  desktop: (r) => [
    'This is the desktop app. Download the new installer and run it: it updates the app in place and keeps your keys, settings and folders.',
    ...(r.platform === 'darwin' ? ['On a Mac: open the .dmg and drag Kadhai into Applications, replacing the old one.'] : []),
    ...(r.platform === 'linux' ? ['On Linux: replace the old AppImage with the new one (or install the .deb).'] : []),
  ],
  git: () => ['This copy is a git clone. Stop Kadhai, then in its folder run:', { code: 'git pull\nnpm install' }, 'and start it again with npm start. Your keys and settings are not in git and stay as they are.'],
  folder: () => ['Download the new version from the release page and put it in place of this folder, keeping your own files (.env, keys.local.json, settings.local.json, agents.local.json, flows.local.json and the other *.local.* files). Then run npm install and npm start.'],
};

const sizeText = (bytes) => (bytes ? ` (${Math.round(bytes / 1e6)} MB)` : '');

function render(r, busy = false) {
  const box = $('#update-status');
  if (!box) return;
  const check = h('button', { class: 'btn sm', type: 'button', disabled: busy, onclick: () => run(true) }, busy ? 'Checking...' : 'Check now');
  const rows = [h('dl', { class: 'about-list' }, h('dt', null, 'This version'), h('dd', null, r?.current ?? '...'), ...(r?.latest ? [h('dt', null, 'Newest'), h('dd', null, r.latest + (r.publishedAt ? `, ${new Date(r.publishedAt).toLocaleDateString()}` : ''))] : []), ...(r?.checkedAt ? [h('dt', null, 'Checked'), h('dd', null, new Date(r.checkedAt).toLocaleString())] : []))];
  let verdict = null;
  if (r && r.ok === false) verdict = h('p', { class: 'update-line warn' }, `[!] Could not check: ${r.error}`);
  else if (r?.ok && r.newer) verdict = h('p', { class: 'update-line ok' }, `Kadhai ${r.latest} is out.`);
  else if (r?.ok && r.latest) verdict = h('p', { class: 'update-line' }, 'You have the newest version.');
  else if (r?.ok) verdict = h('p', { class: 'update-line' }, 'No releases found.');
  const actions = [check];
  if (r?.newer) {
    if (r.download && r.install === 'desktop') actions.unshift(h('button', { class: 'btn sm primary', type: 'button', title: r.download.name, onclick: () => window.open(r.download.url, '_blank', 'noopener') }, `Download${sizeText(r.download.size)}`));
    actions.push(h('button', { class: 'btn sm', type: 'button', onclick: () => window.open(r.url, '_blank', 'noopener') }, "What's new"));
  } else if (r?.page) {
    actions.push(h('button', { class: 'btn sm quiet', type: 'button', onclick: () => window.open(r.page, '_blank', 'noopener') }, 'All releases'));
  }
  const how = r?.newer ? (HOW[r.install] ?? HOW.folder)(r) : [];
  box.replaceChildren(
    ...rows,
    ...(verdict ? [verdict] : []),
    ...how.map((line) => (typeof line === 'string' ? h('p', { class: 'update-how' }, line) : h('pre', { class: 'update-code' }, line.code))),
    ...(r?.newer && r.notes ? [h('details', { class: 'update-notes' }, h('summary', null, 'Release notes'), h('pre', null, r.notes))] : []),
    h('div', { class: 'dialog-actions' }, ...actions),
  );
}

function mark(r) {
  if (r?.ok) prefs.set('updateNewer', r.newer ? r.latest : null);
  const dot = $('#settings-dot');
  if (dot) dot.hidden = !r?.newer;
  const more = $('#settings-dot-more');
  if (more) more.hidden = !r?.newer;
}

async function run(force = false) {
  render(last, true);
  try {
    last = await api.updates(force);
    if (last.ok) prefs.set('updateChecked', String(Date.now()));
  } catch (err) {
    last = { ...(last ?? {}), ok: false, error: err.message };
  }
  render(last);
  mark(last);
  return last;
}

/** Fill in the section: what is known locally at once, GitHub's answer when asked. */
export async function showUpdates() {
  if (!last) {
    try {
      last = await api.updates(false, false);
    } catch {
      // the section still shows its Check button
    }
  }
  render(last);
}

/** The once-a-day check (unless switched off): quietly, and a note only once per new version. */
export async function autoCheck() {
  if (prefs.get('updateAuto') !== 'on') return;
  if (Date.now() - Number(prefs.get('updateChecked', '0')) < DAY) return;
  const r = await run(false);
  if (r?.newer && prefs.get('updateSeen') !== r.latest) {
    prefs.set('updateSeen', r.latest);
    toast(`Kadhai ${r.latest} is out: Settings > updates`, 'ok');
  }
}

export function initUpdates() {
  const auto = $('#update-auto');
  auto.value = prefs.get('updateAuto') === 'on' ? 'on' : 'off';
  auto.onchange = () => {
    prefs.set('updateAuto', auto.value === 'on' ? 'on' : null);
    if (auto.value === 'on') autoCheck().catch(() => {});
  };
  // A newer version found earlier (today) and not installed yet: keep the "new" mark.
  const waiting = prefs.get('updateNewer');
  if (waiting) {
    api.updates(false, false).then((r) => {
      if (r.current !== waiting) mark({ newer: true, latest: waiting });
      else prefs.set('updateNewer', null);
    }).catch(() => {});
  }
  // A little after start, so the page is drawn first.
  setTimeout(() => autoCheck().catch(() => {}), 4000);
}
