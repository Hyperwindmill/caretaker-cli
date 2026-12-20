// Remote orchestration in the installed app: the settings and the ledger as local files, one
// `curl` per request, the planner's messages applied to the database, and the Orchestration
// screen. The protocol and the routes are the pure orchestration-rules.js; this is their world.
// The token never reaches the database: it stays in a file of this computer, as each installed
// app is an instance of its own to the planner.
import { $, state, app, el, when } from './state.js';
import { str } from './rules.js';
import { createClient, createLoop, mergeConfigSave, clampPollSeconds, isDocumentedRoute, handle, curlConfig, curlAnswer, CURL_ARGS, MAX_BODY_BYTES, VERSION_SUFFIX } from './orchestration-rules.js';
import { getDoc, listDocs, setDoc, updateDoc, removeDoc, addDoc } from './data.js';
import { pipe, run } from './platform.js';
import { stopCycle, discardWorktree } from './cycle.js';
import { renderRail } from './render.js';
import { VERSION } from './version.js';
import { openApiDocument } from './openapi.js';

const DIR = '.claude/caretaker-tasks';
const BLANK = { enabled: false, name: '', endpoint: '', token: '', pollSeconds: 15, policy: 'approve', instanceId: '' };
let home = '';
let config = { ...BLANK };
let client = null;
let loop = null;

const file = (name) => `${home}/${DIR}/${name}`;
async function readJson(name, fallback) {
  try { return JSON.parse(await app.desktop.fs.readFile(file(name), 'utf8')); } catch { return fallback; }
}
// Whole file, then renamed into place; readable by the owner only (it holds the token, and the
// bodies of the messages that wait).
async function writeJson(name, value) {
  const tmp = `${file(name)}.tmp`;
  await app.desktop.fs.mkdir(`${home}/${DIR}`, { recursive: true }).catch(() => {});
  await app.desktop.fs.writeFile(tmp, JSON.stringify(value), 'utf8');
  if (app.platform !== 'win32') await run('chmod', ['600', tmp], { timeout: 10000 });
  await app.desktop.fs.rename(tmp, file(name));
}

// One request to the planner: { status, text }, or an error when it could not be reached.
async function request(url, token, body) {
  const r = await pipe('curl', CURL_ARGS, curlConfig(url, token, body), { timeout: 40000, cap: MAX_BODY_BYTES + 16 });
  const answer = r.code === 0 ? curlAnswer(r.stdout) : null;
  if (!answer) throw new Error(str(r.stderr).trim().split('\n').pop() || (r.code === null ? 'The planner did not answer in time, or answered too much.' : `curl ended with code ${r.code}.`));
  return answer;
}

// Caretaker's API description as this board serves it: its own version and words, and none of
// the full server's ports and tokens.
function apiDocument(version, description) {
  const { servers: _servers, security: _security, ...doc } = openApiDocument(version);
  return { ...doc, info: { ...doc.info, description } };
}

// The routes' world: the board's database, and what a route may ask of the running app.
const io = {
  get: getDoc, list: listDocs, set: setDoc, update: updateDoc, remove: removeDoc, add: addDoc,
  running: (taskId) => app.cycles.has(taskId),
  stop: stopCycle,
  discard: discardWorktree,
  forget: async (sessionIds) => { for (const id of sessionIds) if (/^[\w-]+$/.test(id)) await app.desktop.fs.rm(file(`cycles/${id}.jsonl`), { force: true }).catch(() => {}); },
  now: () => new Date().toISOString(),
  openapi: () => apiDocument(`${VERSION}${VERSION_SUFFIX}`, 'The project and task routes of a Caretaker instance, served by a caretaker-tasks board to its planner. Agents, phase gates and the time budget belong to the project here: setting them on a task answers 400, as do remote-backed projects and SDD mode.'),
};

// ---------- the screen
const STATE_TEXT = { off: 'Off', registering: 'Connecting…', connected: 'Connected', error: 'Not connected' };
function refresh() {
  app.orch = { status: client ? client.status() : { state: 'off' }, messages: client ? client.messages() : [] };
  const waiting = app.orch.messages.filter((m) => m.state === 'pending');
  $('oBadge').hidden = waiting.length === 0;
  $('oBadge').textContent = String(waiting.length);
  if (state.screen !== 'orchestration') return;
  renderRail();
  const s = app.orch.status;
  $('oStatus').textContent = !app.canRun ? 'A planner is reached from the installed app, once it may run cycles.'
    : [STATE_TEXT[s.state] || s.state, s.orchestratorName ? `to ${s.orchestratorName}` : '', s.lastPollAt ? `· last asked ${when(s.lastPollAt)}` : '', s.lastError ? `· ${s.lastError}` : ''].filter(Boolean).join(' ');
  $('oStatus').dataset.state = s.state;
  const box = $('oPending');
  const key = waiting.map((m) => m.id).join('\n');
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.replaceChildren();
  if (!waiting.length) return;
  box.append(el('p', 'label', 'Waiting for you'));
  for (const m of [...waiting].reverse()) {
    const item = el('div', 'waiting');
    item.append(el('code', '', `${m.method} ${m.path}`));
    if (m.body !== undefined) item.append(el('pre', '', JSON.stringify(m.body, null, 2)));
    const bar = el('div', 'bar');
    for (const [label, decision, cls] of [['Approve', 'approve', 'act primary'], ['Reject', 'reject', 'act']]) {
      const btn = el('button', cls, label);
      btn.type = 'button';
      btn.addEventListener('click', async () => {
        bar.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        await client.resolve(m.id, decision);
        loop.wake();
        refresh();
      });
      bar.append(btn);
    }
    item.append(bar);
    box.append(item);
  }
}
function fillForm() {
  $('oEnabled').checked = config.enabled === true;
  $('oName').value = str(config.name);
  $('oEndpoint').value = str(config.endpoint);
  $('oToken').value = '';
  $('oToken').placeholder = config.token ? 'Saved. Leave empty to keep it.' : '';
  $('oRemove').checked = false;
  $('oRemoveRow').hidden = !config.token;
  $('oPoll').value = String(clampPollSeconds(config.pollSeconds));
  $('oPolicy').value = config.policy === 'auto' ? 'auto' : 'approve';
  for (const n of $('orchForm').querySelectorAll('input, select, button')) n.disabled = !app.canRun;
}
function typed() {
  return { enabled: $('oEnabled').checked, name: $('oName').value, endpoint: $('oEndpoint').value, token: $('oRemove').checked ? null : $('oToken').value, pollSeconds: $('oPoll').value, policy: $('oPolicy').value };
}
$('orchForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (!client) return;
  $('oError').textContent = '';
  const merged = mergeConfigSave(config, typed());
  if (merged.error) { $('oError').textContent = merged.error; return; }
  if (merged.config.enabled && (!merged.config.endpoint || !merged.config.token)) { $('oError').textContent = 'The address and the token are both needed.'; return; }
  if (!merged.config.instanceId) merged.config.instanceId = crypto.randomUUID();
  try {
    await writeJson('orchestrator.json', merged.config);
    config = merged.config;
    await client.configSaved(merged.purgeLedger);
    fillForm();
    $('oError').textContent = 'Saved.';
    loop.wake();
  } catch (e) {
    $('oError').textContent = `Not saved: ${str((e && e.message) || e).slice(0, 200)}`;
  }
  refresh();
});
$('oTest').addEventListener('click', async () => {
  if (!client) return;
  const merged = mergeConfigSave(config, typed());
  if (merged.error || !merged.config.endpoint || !merged.config.token) { $('oError').textContent = merged.error || 'The address and the token are both needed.'; return; }
  $('oTest').disabled = true;
  $('oError').textContent = 'Asking…';
  const r = await client.test(merged.config.endpoint, merged.config.token);
  $('oError').textContent = r.ok ? `It answers${r.name ? ` as ${r.name}` : ''}.` : `No: ${r.error}`;
  $('oTest').disabled = false;
});

// Called at every change of screen (see render.js).
app.onScreen = () => { if (state.screen === 'orchestration') { $('oPending').dataset.key = '\0'; fillForm(); refresh(); } };

// Once the app may run programs and the store has answered: read the settings and start asking.
let started = false;
export async function startOrchestration() {
  if (started || !app.canRun) return;
  started = true;
  home = str(await app.desktop.os.homedir().catch(() => '')).replace(/[\\/]+$/, '');
  config = { ...BLANK, ...(await readJson('orchestrator.json', {})) };
  if (!config.name) config.name = `Caretaker tasks on ${str(await app.desktop.os.hostname().catch(() => '')) || 'this computer'}`;
  client = createClient({
    loadConfig: async () => config,
    loadLedger: () => readJson('orchestrator-ledger.json', []),
    saveLedger: (records) => writeJson('orchestrator-ledger.json', records),
    request,
    documented: isDocumentedRoute,
    apply: (message) => handle(io, message),
    version: `${VERSION}${VERSION_SUFFIX}`,
  });
  const watched = { cycle: async () => { const went = await client.cycle(); refresh(); return went; }, hasUndelivered: () => client.hasUndelivered() };
  loop = createLoop(watched, () => clampPollSeconds(config.pollSeconds) * 1000, { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t) });
  // A message is applied to the store: not before the store has answered.
  const wait = setInterval(() => { if (app.db && app.confirmed) { clearInterval(wait); loop.start(); } }, 500);
  app.onScreen();
}
