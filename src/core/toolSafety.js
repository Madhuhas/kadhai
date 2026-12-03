/**
 * Which tool calls act on the world (apply, send, submit, approve, delete, post ...)
 * and so wait for the operator's OK, and which only read.
 *
 * Fail closed: a tool is free only when it says it reads (a built-in connector's
 * `reads`, or an MCP server's readOnlyHint) or its name holds a reading verb
 * ("get", "list", "search" ...), and its name carries no acting word anywhere. Anything else asks. An acting word
 * wins over everything, so "mark-message-read" and a server that marks
 * "send-email" read-only both still ask.
 */

// Words that act wherever they stand in a name ("brave_web_search" reads, "run_query" acts).
// Words that are as often nouns ("open", "order", "email") are left out: a name made
// only of them has no reading verb either, so it asks anyway.
const ACTS = new Set([
  'apply', 'send', 'submit', 'approve', 'delete', 'remove', 'post', 'publish', 'reply', 'forward', 'trash', 'share', 'pay',
  'purchase', 'buy', 'transfer', 'upload', 'create', 'update', 'write', 'edit', 'modify', 'insert', 'cancel', 'commit', 'push',
  'merge', 'mark', 'archive', 'invite', 'execute', 'deploy', 'withdraw', 'unsubscribe', 'subscribe', 'grant', 'revoke', 'drop',
  'run', 'exec', 'eval', 'set', 'add', 'put', 'start', 'stop', 'kill', 'restart', 'install', 'uninstall', 'reset', 'restore', 'move',
  'rename', 'schedule', 'invoke', 'trigger', 'comment', 'close', 'book', 'accept', 'decline', 'reject', 'confirm', 'answer', 'skip',
  'save', 'clear', 'refresh', 'regenerate', 'import', 'track', 'escalate', 'report', 'enable', 'disable', 'assign', 'notify',
]);

const READS = new Set([
  'get', 'list', 'search', 'read', 'fetch', 'find', 'inspect', 'query', 'check', 'explain', 'compare', 'assess', 'lookup', 'look',
  'describe', 'show', 'view', 'count', 'preview', 'browse', 'summarize', 'summarise', 'estimate', 'status', 'info', 'validate',
  'verify', 'analyze', 'analyse', 'recommend', 'suggest', 'help', 'ping', 'whoami', 'resolve', 'download', 'diff', 'grep', 'stat',
  'is', 'has', 'can', 'which', 'what',
]);

/** The words of a tool's own name (after "<connection>__"): "apply-to-job" -> ["apply", "to", "job"]. */
export function nameWords(name) {
  const own = String(name ?? '').includes('__') ? String(name).slice(String(name).indexOf('__') + 2) : String(name ?? '');
  return own
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** True when a call to this tool must wait for the operator. `tool` is { name, reads? }. */
export function toolActs(tool) {
  const words = nameWords(tool?.name);
  if (!words.length) return true;
  if (words.some((word) => ACTS.has(word))) return true;
  if (tool?.reads === true) return false;
  return !words.some((word) => READS.has(word));
}
