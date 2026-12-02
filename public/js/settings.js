import { $, h, fmtNum, toast, prefs } from './util.js';
import { state, on, emit } from './store.js';
import { api } from './api.js';
import { initUpdates, showUpdates } from './updates.js';
import { reportBug } from './about.js';
import { showKits } from './kits.js';

/** Register new themes here after adding their variable block to css/themes.css. */
const THEMES = [
  { id: 'light', name: 'Light' },
  { id: 'modern', name: 'Normal light' },
  { id: 'solarized', name: 'Solarized light' },
  { id: 'dark', name: 'Dark' },
  { id: 'dracula', name: 'Dracula' },
  { id: 'nord', name: 'Nord' },
  { id: 'cyberpunk', name: 'Cyberpunk' },
  { id: 'amber', name: 'Amber CRT' },
  { id: 'contrast', name: 'High contrast' },
];

const root = document.documentElement;

// Pick black or white text for whatever accent the user chose.
function inkFor(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#141414' : '#ffffff';
}

function applyAccent(hex) {
  if (hex) {
    root.style.setProperty('--accent', hex);
    root.style.setProperty('--accent-ink', inkFor(hex));
  } else {
    root.style.removeProperty('--accent');
    root.style.removeProperty('--accent-ink');
  }
  $('#accent-pick').value = hex || getComputedStyle(root).getPropertyValue('--accent').trim();
}

function initThemes() {
  const select = $('#theme-select');
  select.append(...THEMES.map((t) => h('option', { value: t.id }, t.name)));
  select.value = THEMES.some((t) => t.id === root.dataset.theme) ? root.dataset.theme : 'light';
  root.dataset.theme = select.value;
  select.onchange = () => {
    root.dataset.theme = select.value;
    prefs.set('theme', select.value);
    applyAccent(prefs.get('accent'));
  };

  const picker = $('#accent-pick');
  picker.oninput = () => {
    prefs.set('accent', picker.value);
    applyAccent(picker.value);
  };
  picker.ondblclick = (e) => {
    e.preventDefault();
    prefs.set('accent', null);
    applyAccent(null);
    toast('Accent reset to the theme default');
  };
  applyAccent(prefs.get('accent'));

  // A taskbar menu closes when you click away from it, open another one, or press Escape.
  const menus = [...document.querySelectorAll('.menu')];
  document.addEventListener('click', (e) => {
    for (const menu of menus) if (menu.open && !menu.contains(e.target)) menu.open = false;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') for (const menu of menus) menu.open = false;
  });
  // Picking something in a menu (browser, about) closes it too: what it opened takes over.
  for (const item of document.querySelectorAll('.menu .menu-item')) item.addEventListener('click', () => (item.closest('details').open = false));
}

// ------------------------------------------------------- provider routes

function renderPill() {
  const { app, providers } = state;
  const active = providers.routes.find((r) => r.id === providers.active);
  $('#route-label').textContent = !app.hasProviders
    ? 'no models yet'
    : active
      ? active.model.split('/').pop()
      : 'models';
  $('#brand-sub').textContent = app.mock ? 'demo mode' : '';
  // A pre-release says so beside the name: "beta" for 1.0.0-beta.1, nothing for 1.0.0.
  const stage = /-(alpha|beta|rc)\b/.exec(app.version ?? '')?.[1];
  $('#beta-tag').hidden = !stage;
  if (stage) $('#beta-tag').textContent = stage;
}

function statusText(route) {
  if (route.overBudget) return 'daily limit';
  if (route.status !== 'cooling') return route.status;
  const left = route.cooldownMs - (Date.now() - state.providers.at);
  return left > 0 ? `cooling ${Math.ceil(left / 1000)}s` : 'ready';
}

// Only some providers report what is left; the rest honestly show a dash.
function quotaText(quota) {
  if (!quota) return '-';
  const parts = [];
  if (quota.remainingRequests != null) parts.push(`${fmtNum(quota.remainingRequests)} req`);
  if (quota.remainingTokens != null) parts.push(`${fmtNum(quota.remainingTokens)} tok`);
  return parts.join(' · ') || '-';
}

// On a phone each row becomes a small card, and data-label names each value (app.css).
const COLUMNS = ['#', 'Provider', 'Model', 'Status', 'Today', 'Left', '429s'];

function renderRoutes() {
  const { routes } = state.providers;
  const body = $('#routes-body');
  if (!routes.length) {
    body.replaceChildren(h('p', { class: 'muted' }, 'No provider routes yet. Add a free API key with the keys button.'));
    return;
  }
  const table = h(
    'table',
    { class: 'routes' },
    h('tr', null, ...COLUMNS.map((t) => h('th', null, t))),
    ...routes.map((r, i) =>
      h(
        'tr',
        { title: r.reason ?? '' },
        h('td', { dataset: { label: '#' } }, String(i + 1)),
        h('td', { dataset: { label: 'Provider' } }, r.label, r.paid ? h('span', { class: 'badge', title: 'Billed to your account' }, 'paid') : null),
        h('td', { dataset: { label: 'Model' } }, r.model),
        h('td', { dataset: { status: r.status, label: 'Status' } }, statusText(r)),
        h('td', { class: 'num', dataset: { label: 'Today' } }, `${fmtNum(r.day.calls)} calls · ${fmtNum(r.day.promptTokens + r.day.completionTokens)} tok`),
        h('td', { class: 'num', dataset: { label: 'Left' } }, quotaText(r.quota)),
        h('td', { class: 'num', dataset: { label: '429s' } }, fmtNum(r.day.rateLimits)),
      ),
    ),
  );
  body.replaceChildren(
    h('p', { class: 'muted' }, 'Routes are tried top to bottom. A 429 benches a route until its limit resets and the request replays on the next one. “Today” is this app’s own usage since midnight; “Left” is what the provider last reported as remaining, where it reports anything.'),
    table,
  );
}

function initRoutes() {
  const dialog = $('#routes-dialog');
  let ticker = null;
  $('#route-pill').onclick = () => {
    renderRoutes();
    dialog.showModal();
    ticker = setInterval(renderRoutes, 1000); // keeps cooldown countdowns moving
  };
  dialog.addEventListener('close', () => clearInterval(ticker));
  dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());
  $('#routes-close').onclick = () => dialog.close();
  $('#routes-skip').onclick = () => api.skipProvider().catch((err) => toast(err.message, 'err'));
  $('#routes-reset').onclick = () => api.resetProviders().catch((err) => toast(err.message, 'err'));

  const refresh = () => {
    renderPill();
    if (dialog.open) renderRoutes();
  };
  on('sync', refresh);
  on('providers', refresh);
}

// ------------------------------------------------------- the settings window

/** Every keyboard shortcut, as listed in the window (the palette lists commands, this lists keys). */
const SHORTCUTS = [
  ['Ctrl+P', 'open a file by name'],
  ['Ctrl+Shift+P or F1', 'every command'],
  ['Ctrl+G', 'go to a line in the open file'],
  ['Ctrl+S', 'save the open file'],
  ['Ctrl+F / Ctrl+H', 'find / replace in the open file'],
  ['Ctrl+Shift+F', 'search all files'],
  ['Ctrl+`', 'the terminal'],
  ['Ctrl+Z / Ctrl+Y', 'undo / redo (editor and flows)'],
  ['Enter', 'send the message (Shift+Enter: a new line)'],
  ['Esc', 'close a menu or dialog, leave full screen'],
];

const TEXT_SIZES = ['0.9', '1', '1.12', '1.25'];

function applyTextSize(value) {
  if (value && value !== '1') root.style.setProperty('--t-scale', value);
  else root.style.removeProperty('--t-scale');
}

function applyMotion(value) {
  if (value === 'off') root.dataset.motion = 'off';
  else delete root.dataset.motion;
  // Redraw the kitchen so its animations stop, or start again.
  const floor = document.querySelector('.floor');
  if (floor) emit('floor', floor);
}

/** A short beep when a run ends, made by the page itself (no sound file, no permission). */
function chime(ok) {
  const when = prefs.get('chime', 'off');
  if (when === 'off' || (when === 'hidden' && document.visibilityState === 'visible' && document.hasFocus())) return;
  try {
    const ctx = new AudioContext();
    const notes = ok ? [660, 880] : [440, 330];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      const t = ctx.currentTime + i * 0.16;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.15, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.16);
    });
    setTimeout(() => ctx.close(), 800);
  } catch {
    // no sound on this computer: nothing to do
  }
}

function initWindow() {
  const dialog = $('#settings-dialog');
  const sections = [...dialog.querySelectorAll('.settings-section')];
  const body = $('#settings-body');

  // The side list: one button per section, which scrolls to it; the one in view is marked.
  const nav = $('#settings-nav');
  const buttons = sections.map((section) => h('button', { class: 'settings-link', type: 'button', onclick: () => section.scrollIntoView({ block: 'start', behavior: 'smooth' }) }, section.dataset.title));
  nav.replaceChildren(...buttons);
  const markInView = () => {
    const top = body.getBoundingClientRect().top;
    let at = 0;
    sections.forEach((s, i) => {
      if (s.getBoundingClientRect().top - top < 60) at = i;
    });
    if (body.scrollTop + body.clientHeight >= body.scrollHeight - 4) at = sections.length - 1;
    buttons.forEach((b, i) => b.classList.toggle('on', i === at));
  };
  body.addEventListener('scroll', markInView, { passive: true });

  $('#shortcut-list').replaceChildren(...SHORTCUTS.flatMap(([keys, what]) => [h('dt', null, h('kbd', null, keys)), h('dd', null, what)]));

  // Look (this browser only).
  const size = $('#text-size');
  size.value = TEXT_SIZES.includes(prefs.get('textSize')) ? prefs.get('textSize') : '1';
  size.onchange = () => {
    prefs.set('textSize', size.value === '1' ? null : size.value);
    applyTextSize(size.value);
  };
  const motion = $('#motion-select');
  motion.value = prefs.get('motion') === 'off' ? 'off' : 'on';
  motion.onchange = () => {
    prefs.set('motion', motion.value === 'off' ? 'off' : null);
    applyMotion(motion.value);
  };

  // Crew (kept by the server: every browser and the CLI see the same). These press the same
  // controls as the taskbar and the chat, so they ask the same questions (running commands freely).
  const flame = $('#set-flame');
  const syncFlame = () => (flame.value = state.app.flame === 'high' ? 'high' : 'low');
  flame.onchange = async () => {
    try {
      await api.setFlame(flame.value);
      emit('flame');
    } catch (err) {
      toast(err.message, 'err');
      syncFlame();
    }
  };
  const exec = $('#set-exec');
  const syncExec = () => (exec.value = state.exec?.mode ?? 'ask');
  exec.onchange = () => {
    const chatMode = $('#exec-mode');
    chatMode.value = exec.value;
    chatMode.dispatchEvent(new Event('change'));
    setTimeout(syncExec, 0); // a refused "run freely" puts both back
  };
  on('flame', syncFlame);
  on('sync', () => {
    syncFlame();
    syncExec();
  });
  on('execmode', syncExec);

  const chimeSel = $('#set-chime');
  chimeSel.value = prefs.get('chime', 'off');
  chimeSel.onchange = () => {
    prefs.set('chime', chimeSel.value === 'off' ? null : chimeSel.value);
    if (chimeSel.value === 'on') chime(true);
  };
  on('rundone', ({ ok } = {}) => chime(ok));

  const viaButton = (id) => () => {
    dialog.close();
    $(`#${id}`)?.click();
  };
  $('#set-keys').onclick = viaButton('keys-btn');
  $('#set-providers').onclick = viaButton('route-pill');
  $('#set-folder').onclick = viaButton('folder-btn');
  $('#set-about-btn').onclick = viaButton('about-btn');
  $('#set-bug-btn').onclick = reportBug;
  $('#set-reset').onclick = () => {
    if (!confirm('Put theme, accent colour, text size, animations, sound, the update check and the window layout back to how they came? Your keys, crew and folders are not touched.')) return;
    for (const key of ['theme', 'accent', 'textSize', 'motion', 'chime', 'updateAuto', 'layout']) prefs.set(key, null);
    location.reload();
  };

  const open = () => {
    syncFlame();
    syncExec();
    $('#set-about-line').textContent = `Kadhai ${state.app.version ?? ''}${state.app.mock ? ', demo mode' : ''}. Look, text size, animations and sound are kept in this browser; the crew settings are kept by Kadhai for every window.`;
    showUpdates();
    showKits(() => dialog.close());
    if (!dialog.open) dialog.showModal();
    body.scrollTop = 0;
    markInView();
  };
  $('#settings-btn').onclick = open;
  $('#settings-close').onclick = () => dialog.close();
  dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());
  initUpdates();
}

export function initSettings() {
  initThemes();
  initRoutes();
  initWindow();
}
