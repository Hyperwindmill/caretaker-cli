// Remote orchestration, as Caretaker reduced: the board registers with a planner (protocol v1,
// docs/orchestration-protocol.md), asks it for messages, applies each one as the REST route of a
// Caretaker instance would, and answers on the next poll. Pure: no DOM, no database, no process.
// What touches the world comes in as `deps` / `io` (see orchestration.js), so everything here is
// tested with fakes, as Caretaker's own orchestrator_core and orchestrator tests do.
import { str, activationStatus, dockerImage } from './rules.js';

export const PROTOCOL_VERSION = 1;
export const MAX_BODY_BYTES = 1_048_576;
export const LEDGER_SIZE = 500;
export const EARLY_POLL_MS = 250;
export const MAX_MESSAGE_CHARS = 100000;
// What tells this board from a full Caretaker in `version` at registration.
export const VERSION_SUFFIX = '-tasks';

// ---------- the settings
const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]', '::1'];
// https anywhere, http on this computer only, never with a name and password in it. '' when valid.
export function validateEndpoint(endpoint) {
  let url;
  try { url = new URL(endpoint); } catch { return 'The address must be a valid URL.'; }
  if (url.username || url.password) return 'The address must not contain credentials.';
  if (url.protocol === 'https:') return '';
  if (url.protocol === 'http:' && LOOPBACK.includes(url.hostname.toLowerCase())) return '';
  return 'Only https:// addresses are allowed (http:// only for localhost, 127.0.0.1 or [::1]).';
}
export function clampPollSeconds(value) {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(n) ? Math.min(3600, Math.max(5, Math.round(n))) : 15;
}
export const endpointUrl = (endpoint, call) => `${str(endpoint).replace(/\/+$/, '')}/${call}`;
// Scheme, host and port: a changed path is the same server.
export function sameHost(a, b) {
  try { return new URL(a).origin === new URL(b).origin; } catch { return false; }
}
// What a save stores. A blank token keeps the saved one, unless the host changed: then the token
// is dropped (it was the other host's) and the messages of the old planner are forgotten.
export function mergeConfigSave(saved, input) {
  const endpoint = str(input.endpoint).trim();
  const error = endpoint ? validateEndpoint(endpoint) : '';
  if (error) return { error };
  const hostChanged = str(saved.endpoint) !== endpoint && !sameHost(str(saved.endpoint), endpoint);
  const typed = str(input.token).replace(/[\r\n]/g, '').trim();
  return {
    config: {
      enabled: input.enabled === true,
      name: str(input.name).trim().slice(0, 100),
      endpoint,
      token: typed || (hostChanged || input.token === null ? '' : str(saved.token)),
      pollSeconds: clampPollSeconds(input.pollSeconds),
      policy: input.policy === 'auto' ? 'auto' : 'approve',
      instanceId: str(saved.instanceId),
    },
    purgeLedger: hostChanged,
  };
}

// ---------- one request, through curl
// The app's page cannot reach another host, so a request is one `curl` process. What it sends
// travels on its input as a curl config (`-K -`), never as arguments: the token must not show in
// the list of processes. Inside the quotes curl undoes `\\` and `\"`.
export const CURL_ARGS = ['-sS', '--max-time', '30', '--proto', '=http,https', '-w', '\\n%{http_code}', '-K', '-'];
const quoted = (s) => `"${str(s).replace(/[\r\n]/g, '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
// `body` undefined is a GET.
export function curlConfig(url, token, body) {
  const lines = [`url = ${quoted(url)}`, `header = ${quoted(`Authorization: Bearer ${token}`)}`];
  if (body !== undefined) lines.push('request = "POST"', 'header = "Content-Type: application/json"', `data-raw = ${quoted(JSON.stringify(body))}`);
  return `${lines.join('\n')}\n`;
}
// curl's output is the answer's body, a line break and the HTTP status. null when it is not.
export function curlAnswer(output) {
  const m = /^([\s\S]*)\n(\d{3})$/.exec(str(output));
  return m ? { status: Number(m[2]), text: m[1] } : null;
}

// ---------- the messages
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
// null: no usable id (dropped). { id, error }: answered 400. Else the message, its path normalized.
export function parseMessage(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof raw.id !== 'string' || !raw.id) return null;
  const id = raw.id;
  if (typeof raw.method !== 'string') return { id, error: 'Message method must be a string.' };
  const method = raw.method.toUpperCase();
  if (!METHODS.includes(method)) return { id, error: `Unsupported HTTP method: ${method}` };
  if (typeof raw.path !== 'string' || !raw.path.startsWith('/') || raw.path.startsWith('//')) return { id, error: 'Message path must start with a single /.' };
  let url;
  try { url = new URL(raw.path, 'http://x'); } catch { return { id, error: 'Invalid message path.' }; }
  if (url.origin !== 'http://x' || !url.pathname.startsWith('/')) return { id, error: 'Invalid message path.' };
  return { id, method, path: `${url.pathname}${url.search}`, ...(raw.body !== undefined ? { body: raw.body } : {}) };
}
export const needsApproval = (policy, method) => policy !== 'auto' && str(method).toUpperCase() !== 'GET';
// A documented route of Caretaker's API (`paths` of its OpenAPI document), or the document itself.
export function isDocumentedRoute(paths, method, pathname) {
  if (!pathname || pathname.includes('?')) return false;
  const m = str(method).toLowerCase();
  if (m === 'get' && pathname === '/api/openapi.json') return true;
  const segs = pathname.split('/');
  return Object.entries(paths || {}).some(([template, ops]) => {
    if (!Object.prototype.hasOwnProperty.call(ops, m)) return false;
    const t = template.split('/');
    return t.length === segs.length && t.every((part, i) => (part.startsWith('{') && part.endsWith('}') ? segs[i].length > 0 : part === segs[i]));
  });
}

// ---------- the ledger: every message received, by id, so that none is applied twice
// A record: { id, method, path, body?, receivedAt, state: 'pending'|'applying'|'done', result?: { status, body? }, resolvedAt?, delivered }
// At the app's start a record still `applying` was cut by the window closing: outcome unknown.
export function recoverLedger(records, nowIso) {
  return (Array.isArray(records) ? records : []).filter((r) => r && typeof r.id === 'string').map((r) => {
    if (r.state !== 'applying') return r;
    const { body: _dropped, ...rest } = r;
    return { ...rest, state: 'done', result: { status: 500, body: { error: 'Interrupted by a restart; outcome unknown.' } }, resolvedAt: nowIso };
  });
}
// Everything not yet answered stays; of what was, the newest, up to LEDGER_SIZE in all.
export function trimLedger(records) {
  if (records.length <= LEDGER_SIZE) return records;
  const settled = (r) => r.state === 'done' && r.delivered;
  let drop = Math.max(0, records.filter(settled).length - Math.max(0, LEDGER_SIZE - records.filter((r) => !settled(r)).length));
  return records.filter((r) => { if (settled(r) && drop > 0) { drop -= 1; return false; } return true; });
}
export const isUndeliveredResult = (r) => r.state === 'done' && !r.delivered && r.result !== undefined;
function masked(value) {
  if (Array.isArray(value)) return value.map(masked);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'repositoryToken' ? '••••' : masked(v)]));
  return value;
}
// For the screen, newest first. The request's body only while it waits for the owner.
export function summarizeLedger(records) {
  return [...records].reverse().map((r) => ({
    id: r.id, method: r.method, path: r.path, receivedAt: r.receivedAt, state: r.state, delivered: r.delivered === true,
    ...(r.result ? { status: r.result.status } : {}),
    ...(r.resolvedAt ? { resolvedAt: r.resolvedAt } : {}),
    ...(r.state === 'pending' && r.body !== undefined ? { body: masked(r.body) } : {}),
  }));
}

// ---------- the client: register when needed, poll, apply, answer
// deps: { loadConfig(), loadLedger(), saveLedger(records), request(url, token, body) -> { status, text }
//         (throws when the planner cannot be reached), apply(message) -> { status, body }, version, now?() }
// Cycles never overlap. A save of the settings (configSaved) retires a cycle already under way:
// it writes nothing more, so the old planner's messages never land after a change of host.
export function createClient(deps) {
  let ledger = null;
  let registered = false;
  let status = { state: 'off' };
  let gen = 0;
  let chain = Promise.resolve();
  const nowIso = () => (deps.now ? deps.now() : new Date()).toISOString();
  const save = () => { ledger = trimLedger(ledger); return deps.saveLedger(ledger); };
  async function ready() {
    if (ledger) return;
    const recovered = recoverLedger(await deps.loadLedger(), nowIso());
    if (!ledger) { ledger = recovered; await save(); }
  }
  const settle = (rec, result) => { delete rec.body; rec.state = 'done'; rec.result = result; rec.resolvedAt = nowIso(); };
  async function applied(message) {
    try {
      const r = await deps.apply(message);
      const body = r.body === undefined ? null : r.body;
      if (new TextEncoder().encode(JSON.stringify(body)).length > MAX_BODY_BYTES) return { status: 413, body: { error: 'Response body exceeded 1 MB limit.' } };
      return { status: r.status, body };
    } catch (e) {
      return { status: 500, body: { error: str((e && e.message) || e).split('\n')[0].slice(0, 300) } };
    }
  }
  // `rec` is already in the ledger as `applying`.
  async function run(rec, message) {
    await save();
    const result = await applied(message);
    if (rec.state === 'applying' && ledger.includes(rec)) { settle(rec, result); await save(); }
  }
  const json = (text) => { try { return JSON.parse(text); } catch { return undefined; } };

  async function once() {
    const mine = gen;
    const stale = () => mine !== gen;
    try {
      await ready();
      const cfg = await deps.loadConfig();
      if (stale()) return false;
      if (!cfg.enabled) { registered = false; status = { state: 'off' }; return false; }
      if (!cfg.endpoint || !cfg.token) { registered = false; status = { state: 'error', lastError: 'The address and the token are both needed.' }; return false; }
      const kept = () => ({ ...(status.orchestratorName ? { orchestratorName: status.orchestratorName } : {}), ...(status.lastPollAt ? { lastPollAt: status.lastPollAt } : {}) });
      const error = (lastError) => { status = { ...status, state: 'error', lastError }; return false; };
      if (!registered) {
        status = { state: 'registering', ...kept() };
        const res = await deps.request(endpointUrl(cfg.endpoint, 'register'), cfg.token, { protocol: PROTOCOL_VERSION, instanceId: cfg.instanceId, name: cfg.name, version: deps.version });
        if (stale()) return false;
        if (res.status < 200 || res.status > 299) return error(`Register failed: HTTP ${res.status}`);
        const data = json(res.text);
        if (data === undefined) return error('Register returned a non-JSON response.');
        if (!data || typeof data !== 'object' || data.ok !== true) return error('Register response did not confirm ok.');
        registered = true;
        status = { state: 'registering', ...kept(), ...(typeof data.name === 'string' ? { orchestratorName: data.name } : {}) };
      }
      const sent = ledger.filter(isUndeliveredResult);
      const res = await deps.request(endpointUrl(cfg.endpoint, 'poll'), cfg.token, { instanceId: cfg.instanceId, results: sent.map((r) => ({ id: r.id, status: r.result.status, body: r.result.body === undefined ? null : r.result.body })) });
      if (stale()) return false;
      if ([401, 403, 404, 409].includes(res.status)) { registered = false; return error(`Poll rejected: HTTP ${res.status}`); }
      if (res.status < 200 || res.status > 299) return error(`Poll failed: HTTP ${res.status}`);
      const data = json(res.text);
      if (data === undefined) return error('Poll returned a non-JSON response.');
      if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.messages)) return error('Poll response has no messages list.');
      // A 2xx answer acknowledges what this poll carried: it is not sent again.
      if (sent.length) { for (const r of sent) { r.delivered = true; if (r.result) delete r.result.body; } await save(); }
      status = { state: 'connected', ...(status.orchestratorName ? { orchestratorName: status.orchestratorName } : {}), lastPollAt: nowIso() };
      for (const raw of data.messages) {
        if (stale()) return false;
        const m = parseMessage(raw);
        if (m === null) { status = { ...status, lastError: 'The planner sent a message without an id.' }; continue; }
        if (ledger.some((r) => r.id === m.id)) continue; // offered again: at-least-once delivery
        const rec = { id: m.id, method: m.method || '', path: m.path || '', receivedAt: nowIso(), state: 'done', delivered: false };
        ledger.push(rec);
        if (m.error) { settle(rec, { status: 400, body: { error: m.error } }); await save(); continue; }
        if (!deps.documented(m.method, new URL(m.path, 'http://x').pathname)) { settle(rec, { status: 404, body: { error: 'Route is not documented in OpenAPI.' } }); await save(); continue; }
        if (m.body !== undefined) rec.body = m.body;
        if (needsApproval(cfg.policy, m.method)) { rec.state = 'pending'; await save(); continue; }
        rec.state = 'applying';
        await run(rec, m);
      }
      return true;
    } catch (e) {
      if (!stale()) status = { ...status, state: 'error', lastError: str((e && e.message) || e).split('\n')[0].slice(0, 300) };
      return false;
    }
  }

  return {
    // One register-if-needed and poll. Never throws; true when the poll's round trip succeeded.
    cycle() { const run1 = chain.then(once); chain = run1.then(() => {}, () => {}); return run1; },
    // The owner's answer to a waiting message: 'ok', 'not_found' or 'not_pending'.
    async resolve(id, decision) {
      await ready();
      const rec = ledger.find((r) => r.id === id);
      if (!rec) return 'not_found';
      if (rec.state !== 'pending') return 'not_pending';
      if (decision === 'reject') { settle(rec, { status: 403, body: { error: 'Rejected by the user.' } }); await save(); return 'ok'; }
      rec.state = 'applying'; // claimed before the first wait: a second approval finds it taken
      await run(rec, { id: rec.id, method: rec.method, path: rec.path, ...(rec.body !== undefined ? { body: rec.body } : {}) });
      return 'ok';
    },
    // Test connection: reachable, the token accepted, the protocol ours. Registers nothing.
    async test(endpoint, token) {
      try {
        const res = await deps.request(endpointUrl(endpoint, 'health'), token, undefined);
        if (res.status < 200 || res.status > 299) return { ok: false, error: `HTTP ${res.status}` };
        const data = json(res.text);
        if (!data || typeof data !== 'object' || data.ok !== true) return { ok: false, error: 'The answer is not a planner\'s.' };
        if (data.protocol !== PROTOCOL_VERSION) return { ok: false, error: `Protocol ${typeof data.protocol === 'number' ? data.protocol : '?'} is not supported (this board speaks ${PROTOCOL_VERSION}).` };
        return { ok: true, name: str(data.name) };
      } catch (e) {
        return { ok: false, error: str((e && e.message) || e).split('\n')[0].slice(0, 300) };
      }
    },
    async configSaved(purgeLedger) {
      await ready();
      gen += 1;
      registered = false;
      status = { state: 'off' };
      if (purgeLedger) { ledger = []; await save(); }
    },
    status: () => status,
    messages: () => summarizeLedger(ledger || []),
    hasUndelivered: () => (ledger || []).some(isUndeliveredResult),
  };
}

// The pace: the owner's interval is the longest gap between two polls. After a poll that went
// through and left a result to deliver, or when the owner just answered a message, the next one
// comes at once, so a chain of messages runs at the speed of the calls. A failed poll waits.
// timers: { set(fn, ms) -> handle, clear(handle) }; pollMs() is read at every turn.
export function createLoop(client, pollMs, timers) {
  let timer = null;
  let running = false;
  let wake = false;
  let on = false;
  async function tick() {
    timer = null;
    running = true;
    const ok = await client.cycle();
    running = false;
    if (!on) return;
    const soon = wake || (ok && client.hasUndelivered());
    wake = false;
    timer = timers.set(tick, soon ? EARLY_POLL_MS : pollMs());
  }
  return {
    start() { if (on) return; on = true; timer = timers.set(tick, 0); },
    stop() { on = false; wake = false; if (timer !== null) timers.clear(timer); timer = null; },
    // Brings the next poll forward; during a poll it only leaves a note, never a second poll.
    wake() {
      if (!on) return;
      if (running) { wake = true; return; }
      if (timer !== null) timers.clear(timer);
      timer = timers.set(tick, EARLY_POLL_MS);
    },
  };
}

// ---------- the routes: what a message does to the board
// The same routes, bodies and answers as a Caretaker instance (packages/cli/src/cli/web/server.ts),
// over the board's own documents. What the board does not have answers 400 with the reason:
// agents and phase gates per task (they are the project's here), remote-backed projects.
// io: { get(path) -> data|null, list(collection, field?, value?) -> [{ id, data }], set(path, data),
//       update(path, patch), remove(path), add(collection, data), running(taskId), stop(taskId, why),
//       discard(taskId) -> '' or the reason it failed, forget(sessionIds), now() -> ISO, openapi() }
const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const ITEM_STATUS = { pending: 'pending', in_progress: 'in_progress', progress: 'in_progress', done: 'done', completed: 'done', complete: 'done', skipped: 'skipped', skip: 'skipped' };
const TASK_STATUS = ['active', 'paused', 'blocked', 'draft', 'done'];
const ROLE_FIELD = { developer: 'agentId', planner: 'plannerAgentId', reviewer: 'reviewerAgentId' };
const TASK_ONLY = ['agentId', 'plannerAgentId', 'reviewerAgentId', 'planningEnabled', 'reviewEnabled', 'sddEnabled', 'maxRunSeconds'];
const ok = (body) => ({ status: 200, body: Array.isArray(body) ? body : { ok: true, ...body } });
const fail = (status, error) => ({ status, body: { ok: false, error } });
const NOT_FOUND = fail(404, 'not found');
const RUNNING = fail(409, 'Task is currently running. Wait for it to finish or pause it first.');
const given = (v) => v !== undefined && v !== null && v !== '';
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const orNull = (v) => (str(v) ? str(v) : null);
const tri = (v) => (typeof v === 'boolean' ? v : null);
const lines = (v) => (Array.isArray(v) ? v.map((c) => str(c).trim()).filter(Boolean) : []);

export function parsePaging(after, limit) {
  const a = after === null ? 0 : /^\d+$/.test(after) ? Number(after) : NaN;
  const l = limit === null ? Infinity : /^\d+$/.test(limit) ? Number(limit) : NaN;
  if (Number.isNaN(a)) return { error: 'after must be a non-negative integer.' };
  if (Number.isNaN(l) || l < 1 || (l !== Infinity && l > 500)) return { error: 'limit must be an integer between 1 and 500.' };
  return { after: a, limit: l };
}
// Caretaker's buildChecklist: an item with an id keeps it, the others get a new one, the order
// is the list's. Without `defaultStatus` every item must say its status.
export function buildChecklist(input, defaultStatus) {
  if (!Array.isArray(input)) return { error: 'checklist must be an array.' };
  const taken = new Set(input.map((i) => (i && typeof i.id === 'string' ? i.id : '')).filter(Boolean));
  let n = 0;
  const fresh = () => { do n += 1; while (taken.has(`c${n}`)); taken.add(`c${n}`); return `c${n}`; };
  const seen = new Set();
  const checklist = [];
  for (let idx = 0; idx < input.length; idx += 1) {
    const item = obj(input[idx]);
    const text = str(item.text).trim();
    if (!text) return { error: `Checklist item ${idx + 1} has no text.` };
    const missing = item.status === undefined || item.status === null;
    const status = missing ? defaultStatus : ITEM_STATUS[str(item.status).trim().toLowerCase()];
    if (!status) return { error: missing ? `Checklist item "${text}" has no status. Allowed values are: pending, in_progress, done, skipped.` : `Invalid checklist item status "${str(item.status)}" for item "${text}". Allowed values are: pending, in_progress, done, skipped.` };
    const id = typeof item.id === 'string' && item.id ? item.id : fresh();
    if (seen.has(id)) return { error: `Duplicate checklist item id "${id}".` };
    seen.add(id);
    checklist.push({ id, text, status });
  }
  return { checklist };
}
const withOrder = (checklist) => (Array.isArray(checklist) ? checklist : []).filter(Boolean).map((i, order) => ({ id: str(i.id), text: str(i.text), status: str(i.status) || 'pending', order }));

// The board's documents in the shapes of Caretaker's API.
export const apiProject = (id, p) => ({
  id, name: str(p.name) || id, description: '', workingDir: str(p.dir), active: true,
  agentId: orNull(p.agentId), plannerAgentId: orNull(p.plannerAgentId), reviewerAgentId: orNull(p.reviewerAgentId),
  planningEnabled: tri(p.planningEnabled), reviewEnabled: tri(p.reviewEnabled), sddEnabled: tri(p.sddEnabled),
  maxRunSeconds: Number(p.maxRunSeconds) > 0 ? Number(p.maxRunSeconds) : null,
  bootstrapCommands: lines(p.bootstrapCommands), teardownCommands: lines(p.teardownCommands),
  dockerImage: orNull(p.dockerImage), repositoryUrl: null, repositoryToken: null,
});
export const apiTask = (id, t) => ({
  id, projectId: str(t.projectId), seq: Number(t.seq) || 0, title: str(t.title), objective: str(t.objective),
  checklist: withOrder(t.checklist), status: str(t.status) || 'draft', blockedReason: orNull(t.blockedReason),
  lockedAt: orNull(t.cycleStartedAt), branch: orNull(t.branch), worktreePath: orNull(t.worktreePath), dockerContainer: orNull(t.dockerContainer),
  archived: t.archived === true, agentId: null, plannerAgentId: null, reviewerAgentId: null,
  planningEnabled: null, reviewEnabled: null, sddEnabled: null, maxRunSeconds: null,
  createdAt: str(t.createdAt), updatedAt: str(t.updatedAt),
});
// A handoff is Caretaker's `chat` from the agent; the board's own notes are `system`.
const apiMessage = (m) => ({
  id: m.n, taskId: str(m.taskId), role: m.role === 'user' ? 'user' : 'assistant',
  messageType: ['plan', 'review', 'cycle', 'system'].includes(m.type) ? m.type : 'chat', content: str(m.content),
  agentId: null, agentLabel: orNull(m.agentLabel), sessionId: orNull(m.sessionId), sessionAgentId: null,
  cycleRole: orNull(m.cycleRole), cycleOutcome: orNull(m.cycleOutcome), createdAt: str(m.createdAt),
});
// A thread's messages get a number the first time a planner reads them, in the order they were
// written, and keep it: a later message always has a greater one, whatever its clock says, so a
// reader that asks for what came `after` a number never misses one.
async function thread(io, taskId) {
  const docs = await io.list('messages', 'taskId', taskId);
  let max = docs.reduce((m, d) => Math.max(m, Number.isInteger(d.data.n) ? d.data.n : 0), 0);
  const fresh = docs.filter((d) => !Number.isInteger(d.data.n)).sort((a, b) => str(a.data.createdAt).localeCompare(str(b.data.createdAt)) || a.id.localeCompare(b.id));
  for (const d of fresh) { max += 1; d.data = { ...d.data, n: max }; await io.update(`messages/${d.id}`, { n: max }); }
  return docs.sort((a, b) => a.data.n - b.data.n);
}
const note = (io, taskId, content, extra) => io.add('messages', { taskId, type: 'system', role: 'system', content, createdAt: io.now(), ...extra });
const cut = (text) => (text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS)}\n[truncated: ${text.length - MAX_MESSAGE_CHARS} characters omitted]` : text);
const busy = (io, id, t) => !!str(t.cycleStartedAt) || io.running(id);
async function reactivated(io, id, task) {
  const project = (await io.get(`projects/${str(task.projectId)}`)) || {};
  return activationStatus(project, (await io.list('messages', 'taskId', id)).map((d) => d.data));
}
// Removes a task with what hangs from it. '' or the reason its worktree could not go.
async function dropTask(io, id, task) {
  if (str(task.worktreePath)) { const why = await io.discard(id); if (why) return why; }
  const docs = await io.list('messages', 'taskId', id);
  await io.forget(docs.map((d) => str(d.data.sessionId)).filter(Boolean));
  for (const d of docs) await io.remove(`messages/${d.id}`);
  await io.remove(`tasks/${id}`);
  return '';
}

// One message, already parsed and on a documented route: { status, body }.
export async function handle(io, message) {
  const url = new URL(message.path, 'http://x');
  const method = message.method;
  const seg = url.pathname.split('/').slice(2); // after /api
  const body = obj(message.body);
  const is = (m, ...shape) => method === m && seg.length === shape.length && shape.every((s, i) => s === '*' || s === seg[i]);
  const id = seg[1] || '';

  if (is('GET', 'openapi.json')) return { status: 200, body: io.openapi() };

  if (is('GET', 'projects')) return ok((await io.list('projects')).map((d) => apiProject(d.id, d.data)));
  if (is('POST', 'projects')) {
    const slug = str(body.id).trim();
    if (!SLUG.test(slug) || slug.length > 40) return fail(400, 'Invalid id: lowercase letters, digits and hyphens, starting with a letter or a digit.');
    if (await io.get(`projects/${slug}`)) return fail(400, `Project id "${slug}" already exists.`);
    const dir = str(body.workingDir).trim();
    if (!/^(\/|~\/|[A-Za-z]:[\\/])/.test(dir)) return fail(400, 'workingDir is needed: the absolute path of the project folder on the computer this board runs on.');
    if (given(body.repositoryUrl)) return fail(400, 'This board has no remote-backed projects: clone the repository yourself and pass its folder as workingDir.');
    if (given(body.dockerImage) && !dockerImage(body)) return fail(400, 'dockerImage must be an image name or the path of a Dockerfile (starting with ./ or /).');
    const agents = new Set((await io.list('agents')).map((d) => d.id));
    for (const f of Object.values(ROLE_FIELD)) if (given(body[f]) && !agents.has(str(body[f]))) return fail(400, `Agent "${str(body[f])}" not found.`);
    await io.set(`projects/${slug}`, {
      name: str(body.name).trim() || slug, dir, nextTaskSeq: 1,
      agentId: str(body.agentId), plannerAgentId: str(body.plannerAgentId), reviewerAgentId: str(body.reviewerAgentId),
      ...(typeof body.planningEnabled === 'boolean' ? { planningEnabled: body.planningEnabled } : {}),
      ...(typeof body.reviewEnabled === 'boolean' ? { reviewEnabled: body.reviewEnabled } : {}),
      ...(typeof body.sddEnabled === 'boolean' ? { sddEnabled: body.sddEnabled } : {}),
      maxRunSeconds: Number(body.maxRunSeconds) > 0 ? Math.round(Number(body.maxRunSeconds)) : 0,
      bootstrapCommands: lines(body.bootstrapCommands), teardownCommands: lines(body.teardownCommands), dockerImage: dockerImage(body),
    });
    return ok({});
  }
  if (seg[0] === 'projects' && seg.length >= 2 && !SLUG.test(id)) return fail(400, 'Invalid id');
  if (is('DELETE', 'projects', '*')) {
    const tasks = await io.list('tasks', 'projectId', id);
    if (tasks.some((d) => busy(io, d.id, d.data))) return RUNNING;
    for (const d of tasks) { const why = await dropTask(io, d.id, d.data); if (why) return fail(500, `Task ${d.id} was kept, and the project with it: ${why}`); }
    await io.remove(`projects/${id}`);
    return ok({});
  }
  if (is('POST', 'projects', '*', 'sync') || is('GET', 'projects', '*', 'repo-status')) {
    return (await io.get(`projects/${id}`)) ? fail(400, 'Project has no repository URL.') : NOT_FOUND;
  }
  if (is('GET', 'projects', '*', 'tasks')) {
    const page = parsePaging(url.searchParams.get('after'), url.searchParams.get('limit'));
    if (page.error) return fail(400, page.error);
    let tasks = (await io.list('tasks', 'projectId', id)).filter((d) => url.searchParams.get('archived') === 'true' || d.data.archived !== true).map((d) => apiTask(d.id, d.data));
    if (url.searchParams.has('after') || url.searchParams.has('limit')) tasks = tasks.sort((a, b) => a.seq - b.seq).filter((t) => t.seq > page.after).slice(0, page.limit);
    return ok(tasks);
  }
  if (is('POST', 'projects', '*', 'tasks')) {
    const project = await io.get(`projects/${id}`);
    if (!project) return fail(400, `Project "${id}" not found.`);
    const title = str(body.title).trim();
    if (!title) return fail(400, 'Title cannot be empty.');
    const perTask = TASK_ONLY.find((f) => given(body[f]));
    if (perTask) return fail(400, `${perTask}: this board sets agents, phase gates and the time budget on the project, not on a task.`);
    const built = buildChecklist(body.checklist === undefined || body.checklist === null ? [] : body.checklist, 'pending');
    if (built.error) return fail(400, built.error);
    const seq = Math.max(1, Number(project.nextTaskSeq) || 1);
    const taskId = `${id}-${seq}`;
    if (await io.get(`tasks/${taskId}`)) return fail(500, `Task ${taskId} already exists: the project's task counter is behind.`);
    const now = io.now();
    const task = { projectId: id, seq, title: title.slice(0, 200), objective: str(body.objective).trim(), status: body.startActive === true ? activationStatus(project, []) : 'draft', blockedReason: '', cycleStartedAt: '', checklist: built.checklist, createdAt: now, updatedAt: now };
    await io.update(`projects/${id}`, { nextTaskSeq: seq + 1 });
    await io.set(`tasks/${taskId}`, task);
    return ok({ task: apiTask(taskId, task) });
  }

  if (seg[0] !== 'tasks' || !id) return fail(404, 'Route is not served by this board.');
  const task = SLUG.test(id) ? await io.get(`tasks/${id}`) : null;
  const touch = (patch) => io.update(`tasks/${id}`, { ...patch, updatedAt: io.now() });

  if (is('GET', 'tasks', '*', 'messages')) {
    const page = parsePaging(url.searchParams.get('after'), url.searchParams.get('limit'));
    if (page.error) return fail(400, page.error);
    if (!task) return ok([]);
    return ok((await thread(io, id)).map((d) => apiMessage(d.data)).filter((m) => m.id > page.after).slice(0, page.limit));
  }
  if (is('POST', 'tasks', '*', 'checklist-item')) {
    const status = ITEM_STATUS[str(body.status).trim().toLowerCase()];
    if (!status) return fail(400, `Invalid status "${str(body.status)}"`);
    if (task) await touch({ checklist: (Array.isArray(task.checklist) ? task.checklist : []).map((i) => (i && i.id === body.itemId ? { ...i, status } : i)) });
    return ok({});
  }
  if (is('POST', 'tasks', '*', 'status')) {
    if (!TASK_STATUS.includes(body.status)) return fail(400, `Invalid status "${str(body.status)}". Allowed values are: ${TASK_STATUS.join(', ')}.`);
    if (!task) return ok({});
    if (body.status === 'active') await touch({ status: await reactivated(io, id, task), blockedReason: '' });
    else { await touch({ status: body.status }); io.stop(id, body.status === 'paused' ? 'paused' : 'stopped'); }
    await note(io, id, `Status set to ${body.status} by the planner.`);
    return ok({});
  }
  if (!task) return NOT_FOUND;

  if (is('PATCH', 'tasks', '*')) {
    const hasTitle = 'title' in body;
    const hasObjective = 'objective' in body;
    if (!hasTitle && !hasObjective) return fail(400, 'Nothing to update: pass title, objective, or both.');
    if (hasTitle && typeof body.title !== 'string') return fail(400, 'title must be a string.');
    if (hasObjective && typeof body.objective !== 'string') return fail(400, 'objective must be a string.');
    const title = hasTitle ? body.title.trim().slice(0, 200) : str(task.title);
    if (!title) return fail(400, 'Title cannot be empty.');
    const objective = hasObjective ? body.objective.trim() : str(task.objective);
    await touch({ title, objective });
    // The objective is what the review grades against: a rewrite leaves a trace on the thread.
    const changes = [...(title !== str(task.title) ? [`Title: "${str(task.title)}" → "${title}".`] : []), ...(objective !== str(task.objective) ? [`Objective, before:\n${str(task.objective)}\n\nObjective, now:\n${objective}`] : [])];
    if (changes.length) await note(io, id, cut(`Task details changed by the planner. ${changes.join('\n\n')}`));
    return ok({ title, objective });
  }
  if (is('DELETE', 'tasks', '*')) {
    if (busy(io, id, task)) return RUNNING;
    const why = await dropTask(io, id, task);
    return why ? fail(500, `The task was kept: ${why}`) : ok({});
  }
  if (is('POST', 'tasks', '*', 'messages')) {
    if (typeof body.content !== 'string' || !body.content.trim()) return fail(400, 'content must be a non-empty string.');
    await io.add('messages', { taskId: id, type: 'chat', role: 'user', content: cut(body.content), agentLabel: 'Planner', createdAt: io.now() });
    // As in Caretaker: a message wakes the task, whatever its status.
    await touch({ status: await reactivated(io, id, task), blockedReason: '' });
    return ok({});
  }
  if (is('PUT', 'tasks', '*', 'checklist')) {
    const built = buildChecklist(body.checklist);
    if (built.error) return fail(400, built.error);
    await touch({ checklist: built.checklist });
    return ok({ checklist: withOrder(built.checklist) });
  }
  if (is('PATCH', 'tasks', '*', 'agent')) {
    const role = body.role === undefined ? 'developer' : body.role;
    if (!ROLE_FIELD[role]) return fail(400, `Invalid role "${str(role)}".`);
    if (busy(io, id, task)) return RUNNING;
    if (given(body.agentId)) return fail(400, 'This board assigns agents on the project, not on a task.');
    return ok({ role, agentId: null });
  }
  if (is('PATCH', 'tasks', '*', 'flags')) {
    const flags = ['planningEnabled', 'reviewEnabled', 'sddEnabled', 'maxRunSeconds'];
    const set = flags.find((f) => given(body[f]));
    if (set) return fail(400, `${set}: this board sets phase gates and the time budget on the project, not on a task.`);
    return ok(Object.fromEntries(flags.map((f) => [f, null])));
  }
  if (is('POST', 'tasks', '*', 'archive')) {
    const paused = task.status === 'active' || task.status === 'reviewing';
    await touch({ archived: true, ...(paused ? { status: 'paused' } : {}) });
    io.stop(id, 'paused');
    await note(io, id, 'Task archived.');
    return ok({});
  }
  if (is('POST', 'tasks', '*', 'unarchive')) {
    await touch({ archived: false });
    await note(io, id, 'Task unarchived.');
    return ok({});
  }
  if (is('POST', 'tasks', '*', 'discard-worktree')) {
    if (!str(task.worktreePath)) return fail(400, 'no worktree');
    if (busy(io, id, task)) return RUNNING;
    const why = await io.discard(id);
    return why ? fail(500, why) : ok({ branch: orNull(task.branch) });
  }
  return fail(404, 'Route is not served by this board.');
}
