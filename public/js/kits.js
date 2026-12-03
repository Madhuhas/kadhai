import { $, h, toast } from './util.js';
import { state, emit } from './store.js';
import { api } from './api.js';
import { openJobs } from './jobs.js';

/**
 * Settings > projects: the project kits (src/core/kits). Setting one up adds files, flows and an agent to
 * the folder that is open; the server leaves anything already there alone and says so, and the result is
 * shown in the card.
 */

const folderName = () => String(state.app.workspaceDir ?? '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || 'this folder';

function card(kit, closeSettings) {
  const result = h('div', { class: 'kit-done', role: 'status' });
  const button = h('button', { class: 'btn sm', type: 'button' }, 'Set up in this folder');
  button.onclick = async () => {
    const what = [`${kit.files.length} files (${kit.files.join(', ')})`, ...kit.flows.map((f) => `the flow "${f.name}"`), ...(kit.agent ? [`the agent ${kit.agent.name}`] : [])];
    if (!confirm(`Set up "${kit.name}" in ${folderName()}?\n\nAdds ${what.join(', ')}.\n\nFiles already there are left as they are. No model is called.`)) return;
    button.disabled = true;
    try {
      const out = await api.applyKit(kit.id);
      result.replaceChildren(
        h('p', { class: 'ok' }, out.added.length ? `Added: ${out.added.join(', ')}.` : 'Nothing new: everything was already there.'),
        ...(out.kept.length ? [h('p', { class: 'muted' }, `Left alone: ${out.kept.map((k) => `${k.what} (${k.why})`).join('; ')}.`)] : []),
        ...(out.open
          ? [
              h('button', {
                class: 'btn sm',
                type: 'button',
                onclick: () => {
                  closeSettings();
                  emit('openfile', { path: out.open });
                },
              }, `Open ${out.open}`),
            ]
          : []),
      );
    } catch (err) {
      toast(err.message);
    } finally {
      button.disabled = false;
    }
  };
  return h(
    'div',
    { class: 'kit' },
    h('h5', null, kit.name),
    h('p', null, kit.blurb),
    h(
      'ul',
      { class: 'kit-adds' },
      h('li', null, `Files: ${kit.files.join(', ')}`),
      ...kit.flows.map((f) => h('li', null, `Flow "${f.name}"${f.enabled ? '' : ' (off until you switch it on)'}: ${f.description}`)),
      ...(kit.agent ? [h('li', null, `Agent ${kit.agent.name}: ${kit.agent.specialty}`)] : []),
    ),
    button,
    result,
    ...(kit.id === 'job-hunt' ? [jobsBox(closeSettings)] : []),
  );
}

/** The Job hunt kit's daily part lives in its own window (taskbar: jobs). */
function jobsBox(closeSettings) {
  const open = h('button', { class: 'btn sm', type: 'button' }, 'Open the jobs window');
  open.onclick = () => {
    closeSettings?.();
    openJobs();
  };
  return h('div', { class: 'jobs-box' }, h('div', { class: 'section-label' }, 'find, apply, track'), h('p', { class: 'muted' }, 'Find jobs that fit your profile, apply to the ones you pick, and keep track of your applications: the jobs button in the taskbar.'), open);
}

/** Fill the projects section; called each time the settings window opens. */
export async function showKits(closeSettings) {
  const list = $('#kit-list');
  if (!list) return;
  try {
    const { kits } = await api.kits();
    list.replaceChildren(...kits.map((kit) => card(kit, closeSettings)));
  } catch (err) {
    list.replaceChildren(h('p', { class: 'muted' }, `Could not load the projects: ${err.message}`));
  }
}
