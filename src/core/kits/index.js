import { AD_PASTED, JOB_HUNT } from './jobHunt.js';

/**
 * Project kits: ready-made starting points (files, flows, a hired agent) set up in the open folder from
 * Settings > projects. A kit only ever adds: a file that is already there is left as it is, a flow or an
 * agent of the same name is not made twice. Nothing a model wrote is in a kit, and setting one up makes
 * no model call.
 */
export const KITS = [JOB_HUNT];

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

/**
 * Put right what an earlier version of a kit saved wrongly, on every start. Job hunt 1.0.0-beta.7: the
 * Tailor on save filter skipped a job ad pasted below the template's line, as jd.md asks. Only that exact
 * filter is changed; a flow the person edited is left alone. Returns the names of the flows repaired.
 */
export async function repairKits(flows) {
  const repaired = [];
  if (!flows?.enabled) return repaired;
  for (const flow of flows.list()) {
    const old = flow.nodes?.find((n) => n.type === 'filter' && n.name === 'Ad pasted?' && n.config?.conditions?.length === 1 &&
      n.config.conditions[0].op === 'not_contains' && n.config.conditions[0].value === 'Paste the job ad below this line');
    if (!old) continue;
    const { id, name, description, tags, onFail, nodes, edges } = flow;
    const fixed = nodes.map((n) => (n === old ? { ...n, config: { ...n.config, conditions: AD_PASTED, combine: 'or' } } : n));
    await flows.save({ name, description, tags, onFail, nodes: fixed, edges }, id);
    repaired.push(name);
  }
  return repaired;
}

/** What the browser sees: no file contents, no functions. */
export function kitList() {
  return KITS.map((kit) => ({
    id: kit.id,
    name: kit.name,
    blurb: kit.blurb,
    files: Object.keys(kit.files),
    flows: kit.flows('').map((f) => ({ name: f.name, description: f.description, enabled: f.enabled })),
    agent: kit.agent ? { name: kit.agent.name, specialty: kit.agent.specialty } : null,
  }));
}

/**
 * Set a kit up in the engine's folder. Returns what was added and what was left alone, with a reason,
 * so the person can see exactly what happened.
 */
export async function applyKit({ workspace, crew, hiring, flows, orchestrator }, id) {
  const kit = KITS.find((k) => k.id === id);
  if (!kit) throw fail('No such project kit', 404);
  if (orchestrator.busy) throw fail('The crew is cooking - set the project up when the run is done', 409);
  const owner = `kit:${kit.id}`;
  const added = [];
  const kept = [];

  for (const [path, content] of Object.entries(kit.files)) {
    if (await workspace.exists(path)) {
      kept.push({ what: path, why: 'already there, left as it is' });
      continue;
    }
    await workspace.writeFile(path, content, { owner });
    added.push(path);
  }

  let agentId = '';
  if (kit.agent) {
    const same = [...crew.agents.values()].find((a) => a.name.toLowerCase() === kit.agent.name.toLowerCase());
    if (same) {
      agentId = same.id;
      kept.push({ what: `agent ${kit.agent.name}`, why: 'already in the crew' });
    } else {
      try {
        const hired = await hiring.hire({ name: kit.agent.name, specialty: kit.agent.specialty, instructions: kit.agent.instructions });
        agentId = hired.id;
        // Only skills that are in this library: a missing one is skipped rather than refused.
        const skills = kit.agent.skills.filter((s) => crew.library.has(s));
        if (skills.length) await hiring.configure(agentId, { skills });
        added.push(`agent ${kit.agent.name}`);
      } catch (err) {
        kept.push({ what: `agent ${kit.agent.name}`, why: err.message });
      }
    }
  }

  if (flows?.enabled) {
    const names = new Set(flows.list().map((f) => f.name.toLowerCase()));
    for (const flow of kit.flows(agentId)) {
      if (names.has(flow.name.toLowerCase())) {
        kept.push({ what: `flow ${flow.name}`, why: 'a flow of that name is already there' });
        continue;
      }
      try {
        const { enabled, ...drawing } = flow;
        const saved = await flows.save(drawing);
        if (!enabled) await flows.setEnabled(saved.id, false);
        added.push(`flow ${flow.name}${enabled ? '' : ' (off until you switch it on)'}`);
      } catch (err) {
        kept.push({ what: `flow ${flow.name}`, why: err.message });
      }
    }
  } else {
    kept.push({ what: 'flows', why: 'flows are set up in the dashboard' });
  }

  return { kit: kit.id, name: kit.name, added, kept, open: kit.open ?? null };
}
