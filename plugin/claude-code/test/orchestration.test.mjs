// Remote orchestration: the protocol client and the routes, with a fake planner and a fake store.
// The cases follow Caretaker's own (packages/cli/src/cli/web/orchestrator_core.test.ts,
// orchestrator.test.ts), since the board is meant to look the same to a planner.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateEndpoint, clampPollSeconds, endpointUrl, mergeConfigSave, curlConfig, curlAnswer, CURL_ARGS,
  parseMessage, needsApproval, isDocumentedRoute, recoverLedger, trimLedger, summarizeLedger, LEDGER_SIZE,
  createClient, createLoop, EARLY_POLL_MS, handle, buildChecklist, parsePaging, MAX_MESSAGE_CHARS,
} from '../skills/board-setup/board/orchestration-rules.js';
import { openApiDocument } from '../skills/board-setup/board/openapi.js';

const openapi = openApiDocument('0.0.0');
const documented = (method, pathname) => isDocumentedRoute(method, pathname);

// ---------- fakes
// A store shaped like the board's database.
function store(seed = {}) {
  const docs = new Map(Object.entries(seed));
  let auto = 0;
  const calls = { stop: [], discard: [], forget: [] };
  const io = {
    docs, calls, discardFails: '', runningIds: new Set(), clock: 0,
    get: async (path) => (docs.has(path) ? structuredClone(docs.get(path)) : null),
    list: async (collection, field, value) => [...docs].filter(([p, d]) => p.startsWith(`${collection}/`) && (field === undefined || d[field] === value)).map(([p, d]) => ({ id: p.slice(collection.length + 1), data: structuredClone(d) })),
    set: async (path, data) => { docs.set(path, structuredClone(data)); },
    update: async (path, patch) => { if (!docs.has(path)) throw new Error(`no ${path}`); docs.set(path, { ...docs.get(path), ...structuredClone(patch) }); },
    remove: async (path) => { docs.delete(path); },
    add: async (collection, data) => { auto += 1; docs.set(`${collection}/m${String(auto).padStart(3, '0')}`, structuredClone(data)); },
    running: (id) => io.runningIds.has(id),
    stop: (id, why) => { calls.stop.push([id, why]); },
    discard: async (id) => { calls.discard.push(id); if (!io.discardFails) docs.set(`tasks/${id}`, { ...docs.get(`tasks/${id}`), worktreePath: '' }); return io.discardFails; },
    forget: async (ids) => { calls.forget.push(...ids); },
    now: () => { io.clock += 1; return new Date(Date.UTC(2026, 0, 1, 0, 0, io.clock)).toISOString(); },
    openapi: () => openapi,
  };
  return io;
}
const web = () => ({ 'projects/web': { name: 'Web', dir: '/w', nextTaskSeq: 1 }, 'agents/dev': { name: 'Dev' } });
const call = (io, method, path, body) => handle(io, { id: 'x', method, path, ...(body !== undefined ? { body } : {}) });

// A planner: answers register and poll, records what it was sent, hands out queued messages.
function planner() {
  const p = {
    calls: [], results: [], queue: [], pollStatus: 200, pollText: null, down: false, name: 'Test Planner',
    request: async (url, token, body) => {
      if (p.down) throw new Error('curl: (7) Failed to connect');
      const what = url.split('/').pop();
      p.calls.push({ what, token, body });
      if (what === 'health') return { status: 200, text: JSON.stringify({ ok: true, protocol: p.protocol ?? 1, name: p.name }) };
      if (what === 'register') return { status: 200, text: JSON.stringify({ ok: true, name: p.name }) };
      if (p.pollStatus !== 200) return { status: p.pollStatus, text: '' };
      if (p.pollText !== null) return { status: 200, text: p.pollText };
      p.results.push(...body.results);
      const answered = new Set(p.results.map((r) => r.id));
      p.queue = p.queue.filter((m) => !answered.has(m.id)); // at-least-once: offered until answered
      return { status: 200, text: JSON.stringify({ messages: p.queue }) };
    },
  };
  return p;
}
function client(p, { policy = 'auto', config = {}, apply, ledger = [] } = {}) {
  const box = { ledger, applied: [], config: { enabled: true, name: 'board', endpoint: 'https://planner.example', token: 't0k', pollSeconds: 15, policy, instanceId: 'i-1', ...config } };
  box.client = createClient({
    loadConfig: async () => box.config,
    loadLedger: async () => structuredClone(box.ledger),
    saveLedger: async (records) => { box.ledger = structuredClone(records); },
    request: p.request,
    documented,
    apply: apply || (async (m) => { box.applied.push(m); return { status: 200, body: { ok: true, did: m.path } }; }),
    version: '9.9.9-tasks',
  });
  return box;
}
const post = (id, path = '/api/tasks/web-1/status') => ({ id, method: 'POST', path, body: { status: 'paused' } });

// ---------- the settings and the protocol's small rules
test('endpoint: https anywhere, http on loopback only, never with credentials', () => {
  assert.equal(validateEndpoint('https://planner.example/base'), null);
  assert.equal(validateEndpoint('http://127.0.0.1:4000'), null);
  assert.equal(validateEndpoint('http://localhost:4000'), null);
  assert.match(validateEndpoint('http://planner.example'), /Only https/);
  assert.match(validateEndpoint('https://me:pw@planner.example'), /credentials/);
  assert.match(validateEndpoint('ftp://planner.example'), /Only https/);
  assert.match(validateEndpoint('nope'), /valid URL/);
  assert.equal(endpointUrl('https://p.example/x//', 'poll'), 'https://p.example/x/poll');
});

test('poll interval: 5 to 3600 seconds, 15 when unreadable', () => {
  assert.deepEqual([1, 5, 20.4, 99999, '30', '', 'x', undefined].map(clampPollSeconds), [5, 5, 20, 3600, 30, 15, 15, 15]);
});

test('saving the settings: a blank token keeps the saved one, a changed host drops it and the messages', () => {
  const saved = { enabled: true, name: 'a', endpoint: 'https://one.example/x', token: 'secret', pollSeconds: 15, policy: 'approve', instanceId: 'i-1' };
  const same = mergeConfigSave(saved, { enabled: true, name: ' b ', endpoint: 'https://one.example/y/', token: '', pollSeconds: '2', policy: 'auto' });
  assert.deepEqual(same, { config: { enabled: true, name: 'b', endpoint: 'https://one.example/y/', token: 'secret', pollSeconds: 5, policy: 'auto', instanceId: 'i-1' }, purgeLedger: false });
  const moved = mergeConfigSave(saved, { enabled: true, endpoint: 'https://two.example', token: '' });
  assert.equal(moved.config.token, '');
  assert.equal(moved.purgeLedger, true);
  assert.equal(mergeConfigSave(saved, { endpoint: 'https://two.example', token: ' new\n' }).config.token, 'new');
  assert.equal(mergeConfigSave(saved, { endpoint: saved.endpoint, token: null }).config.token, '');
  assert.equal(mergeConfigSave(saved, { endpoint: saved.endpoint, policy: 'anything' }).config.policy, 'approve');
  assert.match(mergeConfigSave(saved, { endpoint: 'http://two.example' }).error, /Only https/);
});

test('a request is a curl config on its input: the token is never an argument', () => {
  assert.ok(!CURL_ARGS.join(' ').includes('Bearer'));
  assert.deepEqual(CURL_ARGS.slice(-2), ['-K', '-']);
  const config = curlConfig('https://p.example/poll', 'a"b\\c', { text: 'say "hi"\nnow', path: 'C:\\x' });
  assert.equal(config, [
    'url = "https://p.example/poll"',
    'header = "Authorization: Bearer a\\"b\\\\c"',
    'request = "POST"',
    'header = "Content-Type: application/json"',
    'data-raw = "{\\"text\\":\\"say \\\\\\"hi\\\\\\"\\\\nnow\\",\\"path\\":\\"C:\\\\\\\\x\\"}"',
    '',
  ].join('\n'));
  // A line break in a value cannot start a second option.
  assert.equal(curlConfig('https://p.example/health', 'x\nurl = "http://evil"', undefined).split('\n').length, 3);
  assert.deepEqual(curlAnswer('{"ok":true}\n200'), { status: 200, text: '{"ok":true}' });
  assert.deepEqual(curlAnswer('\n404'), { status: 404, text: '' });
  assert.equal(curlAnswer('curl: (7) failed'), null);
});

test('a message: its id, its method, and a path that cannot leave the API', () => {
  assert.equal(parseMessage(null), null);
  assert.equal(parseMessage({ method: 'GET', path: '/api/projects' }), null);
  assert.equal(parseMessage({ id: '', method: 'GET', path: '/x' }), null);
  assert.deepEqual(parseMessage({ id: 'a', method: 'get', path: '/api/projects?x=1' }), { id: 'a', method: 'GET', path: '/api/projects?x=1' });
  assert.deepEqual(parseMessage({ id: 'a', method: 'POST', path: '/api/x', body: { k: 1 } }), { id: 'a', method: 'POST', path: '/api/x', body: { k: 1 } });
  assert.equal(parseMessage({ id: 'a', method: 'GET', path: '/api/tasks/../projects' }).path, '/api/projects');
  assert.match(parseMessage({ id: 'a', method: 'TRACE', path: '/x' }).error, /Unsupported/);
  assert.match(parseMessage({ id: 'a', method: 7, path: '/x' }).error, /method/);
  for (const path of ['api/x', '//evil.example/x', 'https://evil.example/x', 7]) assert.match(parseMessage({ id: 'a', method: 'GET', path }).error, /path/);
  assert.deepEqual([needsApproval('approve', 'GET'), needsApproval('approve', 'post'), needsApproval('auto', 'DELETE'), needsApproval(undefined, 'PUT')], [false, true, false, true]);
});

test('only Caretaker\'s documented routes are served', () => {
  assert.ok(documented('GET', '/api/projects'));
  assert.ok(documented('post', '/api/projects/web/tasks'));
  assert.ok(documented('PATCH', '/api/tasks/web-1'));
  assert.ok(documented('GET', '/api/openapi.json'));
  for (const [m, p] of [['GET', '/api/fs'], ['PUT', '/api/orchestrator'], ['GET', '/api/tasks//messages'], ['DELETE', '/api/projects'], ['GET', '/api/projects?x=1'], ['GET', '/api/tasks/web-1/messages/extra']]) assert.equal(documented(m, p), false, `${m} ${p}`);
});

test('the ledger: an interrupted message becomes a 500, and only answered ones are trimmed', () => {
  const recovered = recoverLedger([{ id: 'a', state: 'applying', body: { x: 1 }, delivered: false }, { id: 'b', state: 'pending', body: { y: 1 }, delivered: false }, 'junk'], 'NOW');
  assert.deepEqual(recovered[0], { id: 'a', state: 'done', delivered: false, result: { status: 500, body: { error: 'Interrupted by a restart; outcome unknown.' } }, resolvedAt: 'NOW' });
  assert.equal(recovered[1].state, 'pending');
  assert.equal(recovered.length, 2);
  assert.deepEqual(recoverLedger(null, 'NOW'), []);
  const settled = Array.from({ length: LEDGER_SIZE + 10 }, (_, i) => ({ id: `d${i}`, state: 'done', delivered: true }));
  const trimmed = trimLedger([{ id: 'p', state: 'pending', delivered: false }, ...settled, { id: 'u', state: 'done', delivered: false, result: { status: 200 } }]);
  assert.equal(trimmed.length, LEDGER_SIZE);
  assert.deepEqual([trimmed[0].id, trimmed[1].id, trimmed.at(-1).id], ['p', 'd12', 'u']);
  const view = summarizeLedger([{ id: 'a', method: 'POST', path: '/x', receivedAt: 'T', state: 'pending', delivered: false, body: { repositoryToken: 's3cret', deep: [{ repositoryToken: 'x' }] } }, { id: 'b', method: 'GET', path: '/y', receivedAt: 'T', state: 'done', delivered: true, result: { status: 200 }, body: { leak: 1 } }]);
  assert.deepEqual(view.map((m) => m.id), ['b', 'a']);
  assert.equal(view[0].body, undefined);
  assert.deepEqual(view[1].body, { repositoryToken: '••••', deep: [{ repositoryToken: '••••' }] });
});

// ---------- the client
test('disabled: no outbound call, state off', async () => {
  const p = planner();
  const box = client(p, { config: { enabled: false } });
  assert.equal(await box.client.cycle(), false);
  assert.equal(p.calls.length, 0);
  assert.equal(box.client.status().state, 'off');
});

test('enabled without address or token: state error, no outbound call', async () => {
  const p = planner();
  const box = client(p, { config: { token: '' } });
  assert.equal(await box.client.cycle(), false);
  assert.equal(p.calls.length, 0);
  assert.match(box.client.status().lastError, /address and the token/);
});

test('registers once, then polls; the planner\'s name reaches the status', async () => {
  const p = planner();
  const box = client(p);
  assert.equal(await box.client.cycle(), true);
  assert.equal(await box.client.cycle(), true);
  assert.deepEqual(p.calls.map((c) => c.what), ['register', 'poll', 'poll']);
  assert.deepEqual(p.calls[0].body, { protocol: 1, instanceId: 'i-1', name: 'board', version: '9.9.9-tasks' });
  assert.equal(p.calls[0].token, 't0k');
  assert.equal(box.client.status().state, 'connected');
  assert.equal(box.client.status().orchestratorName, 'Test Planner');
});

test('auto policy: a POST is applied and its result rides the next poll, then is not resent', async () => {
  const p = planner();
  const box = client(p);
  p.queue.push(post('m1'));
  await box.client.cycle();
  assert.equal(box.applied.length, 1);
  assert.equal(box.client.hasUndelivered(), true);
  await box.client.cycle();
  assert.deepEqual(p.results, [{ id: 'm1', status: 200, body: { ok: true, did: '/api/tasks/web-1/status' } }]);
  assert.equal(box.client.hasUndelivered(), false);
  await box.client.cycle();
  assert.equal(p.results.length, 1);
  assert.equal(box.ledger[0].result.body, undefined); // a delivered result's body is not kept
});

test('a re-offered message id is applied once', async () => {
  const p = planner();
  const box = client(p);
  p.queue.push(post('m1'));
  p.request = ((orig) => async (...a) => { const r = await orig(...a); p.queue = [post('m1')]; return r; })(p.request);
  await box.client.cycle();
  await box.client.cycle();
  await box.client.cycle();
  assert.equal(box.applied.length, 1);
});

test('approve policy: GET applied at once, POST held; approve applies it; reject yields 403', async () => {
  const p = planner();
  const box = client(p, { policy: 'approve' });
  p.queue.push({ id: 'g', method: 'GET', path: '/api/projects' }, post('a'), post('r'));
  await box.client.cycle();
  assert.deepEqual(box.applied.map((m) => m.id), ['g']);
  assert.deepEqual(box.client.messages().map((m) => [m.id, m.state]), [['r', 'pending'], ['a', 'pending'], ['g', 'done']]);
  assert.deepEqual(box.client.messages()[1].body, { status: 'paused' });
  assert.equal(await box.client.resolve('a', 'approve'), 'ok');
  assert.equal(await box.client.resolve('r', 'reject'), 'ok');
  assert.deepEqual(box.applied.map((m) => [m.id, m.method, m.path, m.body]), [['g', 'GET', '/api/projects', undefined], ['a', 'POST', '/api/tasks/web-1/status', { status: 'paused' }]]);
  await box.client.cycle();
  assert.deepEqual(p.results.map((r) => [r.id, r.status]), [['g', 200], ['a', 200], ['r', 403]]);
  assert.equal(await box.client.resolve('a', 'approve'), 'not_pending');
  assert.equal(await box.client.resolve('nope', 'approve'), 'not_found');
});

test('a pending message offered again stays one, and switching to auto leaves it waiting', async () => {
  const p = planner();
  const box = client(p, { policy: 'approve' });
  p.queue.push(post('a'));
  await box.client.cycle();
  box.config = { ...box.config, policy: 'auto' };
  p.queue.push(post('b'));
  await box.client.cycle();
  assert.deepEqual(box.client.messages().map((m) => [m.id, m.state]), [['b', 'done'], ['a', 'pending']]);
});

test('approving twice at once applies once and the second answers not_pending', async () => {
  const p = planner();
  const box = client(p, { policy: 'approve' });
  p.queue.push(post('a'));
  await box.client.cycle();
  assert.deepEqual(await Promise.all([box.client.resolve('a', 'approve'), box.client.resolve('a', 'approve')]), ['ok', 'not_pending']);
  assert.equal(box.applied.length, 1);
});

test('an undocumented or path-tricked message gets 404 and nothing is applied; a malformed one gets 400', async () => {
  const p = planner();
  const box = client(p);
  p.queue.push({ id: 'fs', method: 'GET', path: '/api/fs?dir=/' }, { id: 'trick', method: 'PUT', path: '/api/tasks/../orchestrator' }, { id: 'bad', method: 'GET', path: '//evil/x' });
  await box.client.cycle();
  await box.client.cycle();
  assert.equal(box.applied.length, 0);
  assert.deepEqual(p.results.map((r) => [r.id, r.status]), [['fs', 404], ['trick', 404], ['bad', 400]]);
});

test('a message without id is dropped and reported in lastError', async () => {
  const p = planner();
  const box = client(p);
  p.queue.push({ method: 'GET', path: '/api/projects' });
  assert.equal(await box.client.cycle(), true);
  assert.match(box.client.status().lastError, /without an id/);
  assert.equal(box.ledger.length, 0);
});

test('poll 401 drops the registration; the next cycle registers again', async () => {
  const p = planner();
  const box = client(p);
  await box.client.cycle();
  p.pollStatus = 401;
  assert.equal(await box.client.cycle(), false);
  assert.match(box.client.status().lastError, /Poll rejected: HTTP 401/);
  p.pollStatus = 200;
  await box.client.cycle();
  assert.deepEqual(p.calls.map((c) => c.what), ['register', 'poll', 'poll', 'register', 'poll']);
});

test('an HTML answer, or messages that are not a list, set lastError and apply nothing; the next cycle still runs', async () => {
  const p = planner();
  const box = client(p);
  p.pollText = '<html>login</html>';
  assert.equal(await box.client.cycle(), false);
  assert.match(box.client.status().lastError, /non-JSON/);
  p.pollText = '{"messages":{}}';
  assert.equal(await box.client.cycle(), false);
  assert.match(box.client.status().lastError, /no messages list/);
  p.pollText = null;
  assert.equal(await box.client.cycle(), true);
});

test('the planner unreachable: state error, and the results stay to be delivered', async () => {
  const p = planner();
  const box = client(p);
  p.queue.push(post('m1'));
  await box.client.cycle();
  p.down = true;
  assert.equal(await box.client.cycle(), false);
  assert.equal(box.client.status().state, 'error');
  assert.match(box.client.status().lastError, /Failed to connect/);
  assert.equal(box.client.hasUndelivered(), true);
  p.down = false;
  await box.client.cycle();
  assert.deepEqual(p.results.map((r) => r.id), ['m1']);
});

test('applying: an answer over the cap is a 413, a route that throws is a 500', async () => {
  const p = planner();
  const big = client(p, { apply: async () => ({ status: 200, body: { text: 'x'.repeat(1_100_000) } }) });
  p.queue.push(post('big'));
  await big.client.cycle();
  assert.equal(big.ledger[0].result.status, 413);
  const p2 = planner();
  const broken = client(p2, { apply: async () => { throw new Error('store is gone\nstack'); } });
  p2.queue.push(post('boom'));
  await broken.client.cycle();
  assert.deepEqual(broken.ledger[0].result, { status: 500, body: { error: 'store is gone' } });
});

test('recovery: a message left applying when the app closed yields a 500 and is not applied again', async () => {
  const p = planner();
  const box = client(p, { ledger: [{ id: 'm1', method: 'POST', path: '/api/tasks/web-1/status', body: { status: 'paused' }, receivedAt: 'T', state: 'applying', delivered: false }] });
  p.queue.push(post('m1'));
  await box.client.cycle();
  assert.equal(box.applied.length, 0);
  assert.deepEqual(p.results.map((r) => [r.id, r.status]), [['m1', 500]]);
});

test('a settings save while a message is applying delivers its real result, and a cycle under the old settings writes nothing more', async () => {
  const p = planner();
  let release;
  const gate = new Promise((go) => { release = go; });
  const box = client(p, { apply: async (m) => { await gate; return { status: 200, body: { did: m.id } }; } });
  p.queue.push(post('m1'), post('m2'));
  const running = box.client.cycle();
  await new Promise((r) => setTimeout(r, 5));
  await box.client.configSaved(false);
  release();
  assert.equal(await running, false);
  // m1 was being applied: its result is kept. m2 was never started under the old settings.
  assert.deepEqual(box.ledger.map((r) => [r.id, r.state, r.result.status]), [['m1', 'done', 200]]);
  await box.client.cycle();
  await box.client.cycle();
  assert.deepEqual(p.results.map((r) => [r.id, r.status, r.body]), [['m1', 200, { did: 'm1' }], ['m2', 200, { did: 'm2' }]]);
});

test('a changed host forgets the old planner\'s messages', async () => {
  const p = planner();
  const box = client(p, { policy: 'approve' });
  p.queue.push(post('a'));
  await box.client.cycle();
  await box.client.configSaved(true);
  assert.deepEqual(box.ledger, []);
  assert.equal(box.client.status().state, 'off');
});

test('test connection reports the planner\'s name; another protocol is a failure; nothing is registered', async () => {
  const p = planner();
  const box = client(p);
  assert.deepEqual(await box.client.test('https://planner.example/', 'tok'), { ok: true, name: 'Test Planner' });
  p.protocol = 2;
  assert.match((await box.client.test('https://planner.example', 'tok')).error, /Protocol 2 is not supported/);
  p.down = true;
  assert.match((await box.client.test('https://planner.example', 'tok')).error, /Failed to connect/);
  assert.deepEqual([...new Set(p.calls.map((c) => c.what))], ['health']);
  assert.equal(p.calls[0].body, undefined);
});

// ---------- the pace
function pace(results) {
  const timers = [];
  let undelivered = false;
  const fake = { cycles: 0, cycle: async () => { fake.cycles += 1; const r = results.shift() ?? { ok: true }; undelivered = !!r.undelivered; return r.ok; }, hasUndelivered: () => undelivered };
  const loop = createLoop(fake, () => 15000, { set: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; }, clear: (t) => { timers.splice(timers.indexOf(t), 1); } });
  const fire = async () => { const t = timers.shift(); await t.fn(); };
  return { fake, loop, timers, fire };
}
test('pace: a result to deliver brings the next poll at once, then the interval comes back', async () => {
  const { loop, timers, fire } = pace([{ ok: true, undelivered: true }, { ok: true }]);
  loop.start();
  await fire();
  assert.equal(timers[0].ms, EARLY_POLL_MS);
  await fire();
  assert.equal(timers[0].ms, 15000);
});
test('pace: a failed poll waits the interval even with results waiting', async () => {
  const { loop, timers, fire } = pace([{ ok: false, undelivered: true }]);
  loop.start();
  await fire();
  assert.equal(timers[0].ms, 15000);
});
test('pace: the owner\'s answer brings the next poll forward, and never starts a second one', async () => {
  const { fake, loop, timers, fire } = pace([]);
  loop.start();
  await fire();
  loop.wake();
  assert.deepEqual(timers.map((t) => t.ms), [EARLY_POLL_MS]);
  // A wake while a poll runs only leaves a note.
  const t = timers.shift();
  const running = t.fn();
  loop.wake();
  assert.equal(timers.length, 0);
  await running;
  assert.deepEqual(timers.map((x) => x.ms), [EARLY_POLL_MS]);
  assert.equal(fake.cycles, 2);
});
test('pace: stop retires the loop; a later wake schedules nothing', async () => {
  const { loop, timers, fire } = pace([]);
  loop.start();
  await fire();
  loop.stop();
  loop.wake();
  assert.equal(timers.length, 0);
});

// ---------- the routes
test('paging and checklists follow Caretaker\'s rules', () => {
  assert.deepEqual(parsePaging(null, null), { after: 0, limit: Infinity });
  assert.deepEqual(parsePaging('3', '10'), { after: 3, limit: 10 });
  for (const [a, l] of [['-1', null], ['x', null], [null, '0'], [null, '501'], [null, '1.5']]) assert.ok(parsePaging(a, l).error);
  assert.deepEqual(buildChecklist([{ text: ' a ', status: 'completed' }, { id: 'c1', text: 'b', status: 'pending' }, { text: 'c', status: 'skip' }]), { checklist: [{ id: 'c2', text: 'a', status: 'done' }, { id: 'c1', text: 'b', status: 'pending' }, { id: 'c3', text: 'c', status: 'skipped' }] });
  assert.deepEqual(buildChecklist([{ text: 'a' }], 'pending').checklist[0].status, 'pending');
  assert.match(buildChecklist([{ text: 'a' }]).error, /has no status/);
  assert.match(buildChecklist([{ text: ' ' }]).error, /item 1 has no text/);
  assert.match(buildChecklist([{ text: 'a', status: 'soon' }]).error, /Invalid checklist item status "soon"/);
  assert.match(buildChecklist([{ id: 'k', text: 'a', status: 'done' }, { id: 'k', text: 'b', status: 'done' }]).error, /Duplicate/);
  assert.match(buildChecklist('x').error, /must be an array/);
});

test('projects: listed in Caretaker\'s shape, created with what the board needs, refused with what it lacks', async () => {
  const io = store(web());
  assert.deepEqual((await call(io, 'GET', '/api/projects')).body, [{ id: 'web', name: 'Web', description: '', workingDir: '/w', active: true, agentId: null, plannerAgentId: null, reviewerAgentId: null, planningEnabled: null, reviewEnabled: null, sddEnabled: null, maxRunSeconds: null, bootstrapCommands: [], teardownCommands: [], dockerImage: null, repositoryUrl: null, repositoryToken: null }]);
  const made = await call(io, 'POST', '/api/projects', { id: 'api', name: 'API', workingDir: '~/src/api', agentId: 'dev', planningEnabled: false, bootstrapCommands: [' npm ci ', ''], dockerImage: './docker/Dockerfile', sddEnabled: true, maxRunSeconds: 600 });
  assert.deepEqual(made, { status: 200, body: { ok: true } });
  assert.deepEqual(io.docs.get('projects/api'), { name: 'API', dir: '~/src/api', nextTaskSeq: 1, agentId: 'dev', plannerAgentId: '', reviewerAgentId: '', planningEnabled: false, sddEnabled: true, maxRunSeconds: 600, bootstrapCommands: ['npm ci'], teardownCommands: [], dockerImage: './docker/Dockerfile' });
  const api = (await call(io, 'GET', '/api/projects')).body.find((x) => x.id === 'api');
  assert.deepEqual([api.sddEnabled, api.dockerImage], [true, './docker/Dockerfile']);
  const refused = async (body, re) => { const r = await call(io, 'POST', '/api/projects', { id: 'p2', name: 'P', workingDir: '/p', ...body }); assert.equal(r.status, 400); assert.match(r.body.error, re); };
  await refused({ id: 'Bad Id' }, /Invalid id/);
  await refused({ id: 'web' }, /already exists/);
  await refused({ workingDir: '' }, /workingDir is needed/);
  await refused({ workingDir: 'relative/path' }, /workingDir is needed/);
  await refused({ repositoryUrl: 'https://git.example/r.git' }, /no remote-backed projects/);
  await refused({ agentId: 'ghost' }, /Agent "ghost" not found/);
  await refused({ dockerImage: '--privileged' }, /image name or the path of a Dockerfile/);
  assert.equal(io.docs.has('projects/p2'), false);
  assert.deepEqual([(await call(io, 'POST', '/api/projects/web/sync')).status, (await call(io, 'GET', '/api/projects/web/repo-status')).status, (await call(io, 'GET', '/api/projects/ghost/repo-status')).status, (await call(io, 'GET', '/api/projects/Bad!/tasks')).status], [400, 400, 404, 400]);
});

test('tasks: created with an id and checklist ids, listed in pages by seq', async () => {
  const io = store(web());
  const made = await call(io, 'POST', '/api/projects/web/tasks', { title: ' Add export ', objective: 'CSV', checklist: [{ text: 'write it' }, { id: 'keep', text: 'test it', status: 'done' }], startActive: true });
  assert.equal(made.status, 200);
  assert.deepEqual(made.body.task, { id: 'web-1', projectId: 'web', seq: 1, title: 'Add export', objective: 'CSV', checklist: [{ id: 'c1', text: 'write it', status: 'pending', order: 0 }, { id: 'keep', text: 'test it', status: 'done', order: 1 }], status: 'planning', blockedReason: null, lockedAt: null, branch: null, worktreePath: null, dockerContainer: null, archived: false, agentId: null, plannerAgentId: null, reviewerAgentId: null, planningEnabled: null, reviewEnabled: null, sddEnabled: null, maxRunSeconds: null, createdAt: made.body.task.createdAt, updatedAt: made.body.task.createdAt });
  assert.equal(io.docs.get('projects/web').nextTaskSeq, 2);
  assert.deepEqual(io.docs.get('tasks/web-1').checklist, [{ id: 'c1', text: 'write it', status: 'pending' }, { id: 'keep', text: 'test it', status: 'done' }]);
  assert.equal((await call(io, 'POST', '/api/projects/web/tasks', { title: 'Draft', objective: '' })).body.task.status, 'draft');
  io.docs.set('projects/web', { ...io.docs.get('projects/web'), planningEnabled: false });
  assert.equal((await call(io, 'POST', '/api/projects/web/tasks', { title: 'Straight', objective: '', startActive: true })).body.task.status, 'active');
  for (const [body, re] of [[{ title: ' ', objective: '' }, /Title cannot be empty/], [{ title: 't', objective: '', agentId: 'dev' }, /agentId: this board sets agents/], [{ title: 't', objective: '', reviewEnabled: false }, /reviewEnabled/], [{ title: 't', objective: '', checklist: [{ text: '' }] }, /no text/]]) {
    const r = await call(io, 'POST', '/api/projects/web/tasks', body);
    assert.equal(r.status, 400);
    assert.match(r.body.error, re);
  }
  assert.match((await call(io, 'POST', '/api/projects/ghost/tasks', { title: 't', objective: '' })).body.error, /Project "ghost" not found/);
  assert.equal(io.docs.get('projects/web').nextTaskSeq, 4);
  await call(io, 'POST', '/api/tasks/web-2/archive');
  const ids = async (query) => (await call(io, 'GET', `/api/projects/web/tasks${query}`)).body.map((t) => t.id);
  assert.deepEqual(await ids(''), ['web-1', 'web-3']);
  assert.deepEqual(await ids('?archived=true'), ['web-1', 'web-2', 'web-3']);
  assert.deepEqual(await ids('?archived=true&limit=2'), ['web-1', 'web-2']);
  assert.deepEqual(await ids('?archived=true&limit=2&after=2'), ['web-3']);
  assert.equal((await call(io, 'GET', '/api/projects/web/tasks?limit=0')).status, 400);
  assert.deepEqual(await ids('').then(() => call(io, 'GET', '/api/projects/ghost/tasks')).then((r) => r.body), []);
});

const withTask = (task = {}) => store({ ...web(), 'tasks/web-1': { projectId: 'web', seq: 1, title: 'T', objective: 'O', status: 'active', checklist: [{ id: 'c1', text: 'a', status: 'pending' }], createdAt: 'A', updatedAt: 'A', ...task } });

test('a task\'s title, objective and checklist', async () => {
  const io = withTask();
  assert.deepEqual((await call(io, 'PATCH', '/api/tasks/web-1', { title: ' New ', objective: 'Better' })).body, { ok: true, title: 'New', objective: 'Better' });
  const audit = [...io.docs.values()].find((d) => d.type === 'system');
  assert.match(audit.content, /Task details changed by the planner\. Title: "T" → "New"\.\n\nObjective, before:\nO\n\nObjective, now:\nBetter/);
  assert.deepEqual([(await call(io, 'PATCH', '/api/tasks/web-1', {})).status, (await call(io, 'PATCH', '/api/tasks/web-1', { title: ' ' })).status, (await call(io, 'PATCH', '/api/tasks/web-1', { objective: 7 })).status, (await call(io, 'PATCH', '/api/tasks/ghost', { title: 'x' })).status], [400, 400, 400, 404]);
  const put = await call(io, 'PUT', '/api/tasks/web-1/checklist', { checklist: [{ text: 'new', status: 'pending' }, { id: 'c1', text: 'a2', status: 'done' }] });
  assert.deepEqual(put.body, { ok: true, checklist: [{ id: 'c2', text: 'new', status: 'pending', order: 0 }, { id: 'c1', text: 'a2', status: 'done', order: 1 }] });
  assert.deepEqual([(await call(io, 'PUT', '/api/tasks/web-1/checklist', { checklist: [{ text: 'x' }] })).status, (await call(io, 'PUT', '/api/tasks/ghost/checklist', { checklist: [] })).status], [400, 404]);
  assert.deepEqual((await call(io, 'POST', '/api/tasks/web-1/checklist-item', { itemId: 'c2', status: 'in_progress' })).body, { ok: true });
  assert.equal(io.docs.get('tasks/web-1').checklist[0].status, 'in_progress');
  // An unknown task or item still answers ok and changes nothing; an unknown status does not.
  assert.deepEqual([(await call(io, 'POST', '/api/tasks/ghost/checklist-item', { itemId: 'c1', status: 'done' })).status, (await call(io, 'POST', '/api/tasks/web-1/checklist-item', { itemId: 'nope', status: 'done' })).status, (await call(io, 'POST', '/api/tasks/web-1/checklist-item', { itemId: 'c1', status: 'soon' })).status], [200, 200, 400]);
});

test('status: active reactivates through planning, anything else stops the running cycle', async () => {
  const io = withTask({ status: 'blocked', blockedReason: 'why' });
  await call(io, 'POST', '/api/tasks/web-1/status', { status: 'active' });
  assert.deepEqual([io.docs.get('tasks/web-1').status, io.docs.get('tasks/web-1').blockedReason], ['planning', '']);
  io.docs.set('messages/plan', { taskId: 'web-1', type: 'plan', createdAt: 'B' });
  await call(io, 'POST', '/api/tasks/web-1/status', { status: 'active' });
  assert.equal(io.docs.get('tasks/web-1').status, 'active');
  assert.deepEqual(io.calls.stop, []);
  await call(io, 'POST', '/api/tasks/web-1/status', { status: 'paused' });
  await call(io, 'POST', '/api/tasks/web-1/status', { status: 'done' });
  assert.equal(io.docs.get('tasks/web-1').status, 'done');
  assert.deepEqual(io.calls.stop, [['web-1', 'paused'], ['web-1', 'stopped']]);
  assert.ok([...io.docs.values()].some((d) => d.content === 'Status set to paused by the planner.'));
  assert.deepEqual([(await call(io, 'POST', '/api/tasks/web-1/status', { status: 'reviewing' })).status, (await call(io, 'POST', '/api/tasks/ghost/status', { status: 'paused' })).status], [400, 200]);
});

test('a message wakes the task; the thread is read in pages that never skip', async () => {
  const io = withTask({ status: 'done' });
  io.docs.set('messages/zz', { taskId: 'web-1', type: 'handoff', role: 'assistant', content: 'first', agentLabel: 'Dev · m', createdAt: '2025-01-01T00:00:01Z' });
  io.docs.set('messages/c-s1', { taskId: 'web-1', type: 'cycle', role: 'system', content: '', sessionId: 's1', cycleRole: 'developer', cycleOutcome: 'completed', createdAt: '2025-01-01T00:00:00Z' });
  io.docs.set('messages/plan', { taskId: 'web-1', type: 'plan', role: 'assistant', content: 'the plan', createdAt: '2025-01-01T00:00:02Z' });
  const first = (await call(io, 'GET', '/api/tasks/web-1/messages?limit=2')).body;
  assert.deepEqual(first.map((m) => [m.id, m.messageType, m.role, m.content]), [[1, 'cycle', 'assistant', ''], [2, 'chat', 'assistant', 'first']]);
  assert.deepEqual([first[0].sessionId, first[0].cycleRole, first[0].cycleOutcome, first[1].agentLabel], ['s1', 'developer', 'completed', 'Dev · m']);
  assert.deepEqual((await call(io, 'POST', '/api/tasks/web-1/messages', { content: 'please also do X' })).body, { ok: true });
  assert.equal(io.docs.get('tasks/web-1').status, 'active'); // a plan exists: straight to active
  // A message written with a clock far behind still comes after what was already read.
  io.docs.set('messages/aa', { taskId: 'web-1', type: 'system', role: 'system', content: 'late, old clock', createdAt: '2020-01-01T00:00:00Z' });
  const rest = (await call(io, 'GET', '/api/tasks/web-1/messages?after=2')).body;
  assert.deepEqual(rest.map((m) => [m.id, m.messageType, m.role, m.content]), [[3, 'plan', 'assistant', 'the plan'], [4, 'system', 'assistant', 'late, old clock'], [5, 'chat', 'user', 'please also do X']]);
  assert.deepEqual((await call(io, 'GET', '/api/tasks/web-1/messages')).body.map((m) => m.id), [1, 2, 3, 4, 5]);
  const long = await call(io, 'POST', '/api/tasks/web-1/messages', { content: 'y'.repeat(MAX_MESSAGE_CHARS + 7) });
  assert.equal(long.status, 200);
  assert.match((await call(io, 'GET', '/api/tasks/web-1/messages?after=5')).body[0].content, /\n\[truncated: 7 characters omitted\]$/);
  assert.deepEqual([(await call(io, 'POST', '/api/tasks/web-1/messages', { content: ' ' })).status, (await call(io, 'POST', '/api/tasks/ghost/messages', { content: 'x' })).status, (await call(io, 'GET', '/api/tasks/web-1/messages?after=x')).status], [400, 404, 400]);
  assert.deepEqual((await call(io, 'GET', '/api/tasks/ghost/messages')).body, []);
});

test('archive pauses a working task; agents and gates per task are the project\'s here', async () => {
  const io = withTask();
  await call(io, 'POST', '/api/tasks/web-1/archive');
  assert.deepEqual([io.docs.get('tasks/web-1').archived, io.docs.get('tasks/web-1').status], [true, 'paused']);
  assert.deepEqual(io.calls.stop, [['web-1', 'paused']]);
  await call(io, 'POST', '/api/tasks/web-1/unarchive');
  assert.deepEqual([io.docs.get('tasks/web-1').archived, io.docs.get('tasks/web-1').status], [false, 'paused']);
  assert.deepEqual((await call(io, 'PATCH', '/api/tasks/web-1/agent', { agentId: null, role: 'planner' })).body, { ok: true, role: 'planner', agentId: null });
  assert.match((await call(io, 'PATCH', '/api/tasks/web-1/agent', { agentId: 'dev' })).body.error, /on the project/);
  assert.equal((await call(io, 'PATCH', '/api/tasks/web-1/agent', { role: 'boss' })).status, 400);
  assert.deepEqual((await call(io, 'PATCH', '/api/tasks/web-1/flags', { planningEnabled: null })).body, { ok: true, planningEnabled: null, reviewEnabled: null, sddEnabled: null, maxRunSeconds: null });
  assert.match((await call(io, 'PATCH', '/api/tasks/web-1/flags', { maxRunSeconds: 60 })).body.error, /maxRunSeconds/);
  assert.deepEqual([(await call(io, 'POST', '/api/tasks/ghost/archive')).status, (await call(io, 'PATCH', '/api/tasks/ghost/flags', {})).status], [404, 404]);
});

test('discard and delete: never under a running cycle, and a worktree that cannot go keeps the task', async () => {
  const io = withTask({ worktreePath: '/wt/web-1', branch: 'b' });
  io.docs.set('messages/c-s1', { taskId: 'web-1', type: 'cycle', sessionId: 's1', createdAt: 'B' });
  io.docs.set('messages/other', { taskId: 'web-9', type: 'chat', createdAt: 'B' });
  io.runningIds.add('web-1');
  assert.deepEqual([(await call(io, 'POST', '/api/tasks/web-1/discard-worktree')).status, (await call(io, 'DELETE', '/api/tasks/web-1')).status, (await call(io, 'DELETE', '/api/projects/web')).status, (await call(io, 'PATCH', '/api/tasks/web-1/agent', {})).status], [409, 409, 409, 409]);
  io.runningIds.clear();
  io.discardFails = 'The worktree was kept: push refused';
  assert.deepEqual((await call(io, 'POST', '/api/tasks/web-1/discard-worktree')).body, { ok: false, error: 'The worktree was kept: push refused' });
  assert.equal((await call(io, 'DELETE', '/api/tasks/web-1')).status, 500);
  assert.equal((await call(io, 'DELETE', '/api/projects/web')).status, 500);
  assert.ok(io.docs.has('tasks/web-1') && io.docs.has('projects/web'));
  io.discardFails = '';
  assert.deepEqual((await call(io, 'POST', '/api/tasks/web-1/discard-worktree')).body, { ok: true, branch: 'b' });
  assert.equal((await call(io, 'POST', '/api/tasks/web-1/discard-worktree')).status, 400);
  io.docs.set('tasks/web-1', { ...io.docs.get('tasks/web-1'), worktreePath: '/wt/web-1' });
  assert.deepEqual((await call(io, 'DELETE', '/api/tasks/web-1')).body, { ok: true });
  assert.deepEqual([io.docs.has('tasks/web-1'), io.docs.has('messages/c-s1'), io.docs.has('messages/other')], [false, false, true]);
  assert.deepEqual(io.calls.forget, ['s1']);
  assert.equal((await call(io, 'DELETE', '/api/tasks/web-1')).status, 404);
  await call(io, 'POST', '/api/projects/web/tasks', { title: 'again', objective: '' });
  assert.deepEqual((await call(io, 'DELETE', '/api/projects/web')).body, { ok: true });
  assert.deepEqual([...io.docs.keys()].filter((k) => !k.startsWith('agents/')), ['messages/other']);
});

test('the API description travels through the channel, and every documented route is served', async () => {
  const io = withTask();
  assert.equal((await call(io, 'GET', '/api/openapi.json')).body.openapi, '3.1.0');
  for (const [template, ops] of Object.entries(openapi.paths)) {
    for (const method of Object.keys(ops)) {
      const r = await call(store(web()), method.toUpperCase(), template.replace('{id}', template.startsWith('/api/projects') ? 'web' : 'web-1'), {});
      assert.notEqual(r.body.error, 'Route is not served by this board.', `${method} ${template}`);
    }
  }
});
