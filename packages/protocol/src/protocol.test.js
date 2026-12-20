import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PROTOCOL_VERSION, validateEndpoint, clampPollSeconds, endpointUrl, parseMessage, needsApproval,
  openApiDocument, isDocumentedRoute, paths,
  TASK_STATUSES, ROLES, TRANSITIONS, MAX_REVIEW_ROUNDS, activationPhase, completionPhase,
  reviewTransition, reviewRoundLabel, parseReviewVerdict,
} from './index.js';

test('protocol version 1', () => {
  assert.equal(PROTOCOL_VERSION, 1);
});

test('validateEndpoint: https anywhere, http on loopback only, never credentials', () => {
  for (const ok of ['https://orch.example/v1', 'http://127.0.0.1:4000', 'http://localhost:4000', 'http://[::1]:4000']) assert.equal(validateEndpoint(ok), null, ok);
  assert.match(validateEndpoint('http://orch.example'), /Only https/);
  assert.match(validateEndpoint('ftp://orch.example'), /Only https/);
  assert.match(validateEndpoint('https://me:pw@orch.example'), /credentials/);
  assert.match(validateEndpoint('nope'), /valid URL/);
});

test('clampPollSeconds and endpointUrl', () => {
  assert.deepEqual([1, 5, 20.4, 99999, '30', '', 'x', undefined].map(clampPollSeconds), [5, 5, 20, 3600, 30, 15, 15, 15]);
  assert.equal(endpointUrl('https://p.example/x//', 'poll'), 'https://p.example/x/poll');
});

test('parseMessage normalizes or refuses', () => {
  assert.equal(parseMessage(null), null);
  assert.equal(parseMessage([]), null);
  assert.equal(parseMessage({ id: '', method: 'GET', path: '/x' }), null);
  assert.deepEqual(parseMessage({ id: 'a', method: 'get', path: '/api/projects?x=1' }), { id: 'a', method: 'GET', path: '/api/projects?x=1' });
  assert.deepEqual(parseMessage({ id: 'a', method: 'POST', path: '/api/x', body: { k: 1 } }), { id: 'a', method: 'POST', path: '/api/x', body: { k: 1 } });
  assert.equal(parseMessage({ id: 'a', method: 'GET', path: '/api/tasks/../projects' }).path, '/api/projects');
  assert.match(parseMessage({ id: 'a', method: 'TRACE', path: '/x' }).error, /Unsupported/);
  assert.match(parseMessage({ id: 'a', method: 7, path: '/x' }).error, /method/);
  for (const path of ['api/x', '//evil.example/x', 'https://evil.example/x', 7]) assert.match(parseMessage({ id: 'a', method: 'GET', path }).error, /path/);
});

test('needsApproval: only auto lets writes through', () => {
  assert.deepEqual(
    [needsApproval('approve', 'GET'), needsApproval('approve', 'post'), needsApproval('auto', 'DELETE'), needsApproval(undefined, 'PUT')],
    [false, true, false, true],
  );
});

const doc = openApiDocument('1.2.3');
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const operations = Object.entries(doc.paths).flatMap(([path, item]) => METHODS.filter((m) => item[m]).map((m) => ({ path, method: m, op: item[m] })));

test('the document carries the version and the bearer scheme', () => {
  assert.equal(doc.openapi, '3.1.0');
  assert.equal(doc.info.version, '1.2.3');
  assert.equal(doc.components.securitySchemes.bearerAuth.scheme, 'bearer');
  assert.equal(doc.paths, paths);
});

test('every $ref resolves to a declared schema', () => {
  const refs = JSON.stringify(doc).match(/#\/components\/schemas\/\w+/g) ?? [];
  assert.ok(refs.length > 0);
  for (const r of refs) assert.ok(doc.components.schemas[r.split('/').pop()], r);
});

test('every operation has a summary, a tag, a success response and its path parameters', () => {
  assert.ok(operations.length > 0);
  for (const { path, method, op } of operations) {
    const where = `${method} ${path}`;
    assert.ok(op.summary, where);
    assert.ok(op.tags?.length, where);
    assert.ok(op.responses?.[200], where);
    for (const [, name] of path.matchAll(/\{(\w+)\}/g)) {
      assert.ok((op.parameters ?? []).some((p) => p.in === 'path' && p.name === name && p.required), `${where} misses {${name}}`);
    }
  }
});

test('isDocumentedRoute matches documented operations only', () => {
  assert.equal(isDocumentedRoute('GET', '/api/projects'), true);
  assert.equal(isDocumentedRoute('post', '/api/projects/acme/tasks'), true);
  assert.equal(isDocumentedRoute('GET', '/api/openapi.json'), true);
  assert.equal(isDocumentedRoute('PUT', '/api/projects'), false);
  assert.equal(isDocumentedRoute('GET', '/api/projects/a/b/tasks'), false);
  assert.equal(isDocumentedRoute('GET', '/api/projects//tasks'), false);
  assert.equal(isDocumentedRoute('GET', '/api/projects?x=1'), false);
  assert.equal(isDocumentedRoute('GET', '/api/fs/list'), false);
  assert.equal(isDocumentedRoute('GET', '/api/orchestrator'), false);
  assert.equal(isDocumentedRoute('GET', '/api/projects', {}), false);
  assert.equal(isDocumentedRoute('GET', '/api/x/7', { '/api/x/{id}': { get: {} } }), true);
});

test('the task schema lists every status', () => {
  assert.deepEqual(doc.components.schemas.Task.properties.status.enum, TASK_STATUSES);
});

test('activation and completion', () => {
  assert.equal(activationPhase(true, false), 'planning');
  assert.equal(activationPhase(true, true), 'active');
  assert.equal(activationPhase(false, false), 'active');
  assert.equal(completionPhase(true), 'reviewing');
  assert.equal(completionPhase(false), 'done');
});

test('review rounds: PASS finalizes, the last request for changes blocks, an unblock grants one more', () => {
  assert.equal(reviewTransition('pass', 1), 'done');
  assert.equal(reviewTransition('pass', MAX_REVIEW_ROUNDS + 1), 'done');
  assert.equal(reviewTransition('changes', MAX_REVIEW_ROUNDS - 1), 'reopen');
  assert.equal(reviewTransition('changes', MAX_REVIEW_ROUNDS), 'block');
  assert.equal(reviewTransition('changes', MAX_REVIEW_ROUNDS + 1), 'block');
  assert.equal(reviewRoundLabel(2), `2/${MAX_REVIEW_ROUNDS}`);
  assert.equal(reviewRoundLabel(MAX_REVIEW_ROUNDS + 1), String(MAX_REVIEW_ROUNDS + 1));
});

test('parseReviewVerdict: the last verdict line wins, anything else asks for changes', () => {
  assert.equal(parseReviewVerdict('ok\nREVIEW_RESULT: PASS'), 'pass');
  assert.equal(parseReviewVerdict('REVIEW_RESULT: PASS\nREVIEW_RESULT: CHANGES_REQUESTED'), 'changes');
  assert.equal(parseReviewVerdict('REVIEW_RESULT: CHANGES_REQUESTED\nREVIEW_RESULT: pass'), 'pass');
  assert.equal(parseReviewVerdict('fine, I think'), 'changes');
});

test('the transition table agrees with the rules and names real statuses', () => {
  for (const t of TRANSITIONS) {
    assert.ok(t.from === '*' || TASK_STATUSES.includes(t.from), t.from);
    assert.ok(TASK_STATUSES.includes(t.to), t.to);
  }
  const to = (from, event) => TRANSITIONS.filter((t) => t.from === from && t.event === event).map((t) => t.to).sort();
  assert.deepEqual(to('*', 'activate'), [activationPhase(false, false), activationPhase(true, false)].sort());
  assert.deepEqual(to('active', 'complete'), [completionPhase(false), completionPhase(true)].sort());
  assert.deepEqual(to('reviewing', 'review-changes'), ['active', 'blocked']);
  for (const status of Object.keys(ROLES)) assert.ok(TASK_STATUSES.includes(status));
});

// The caretaker-tasks board (plugin/claude-code) has no build step: it ships these modules as
// files of its own. CI runs this test, not the plugin's, so the copies are checked here too.
test("the caretaker-tasks board's copies are these modules, byte for byte", async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const board = new URL('../../../plugin/claude-code/skills/board-setup/board/', import.meta.url);
  if (!existsSync(board)) return;
  for (const name of ['envelope.js', 'openapi.js', 'phases.js']) {
    assert.equal(
      readFileSync(new URL(name, board), 'utf8'),
      readFileSync(new URL(`./${name}`, import.meta.url), 'utf8'),
      `board/${name} differs: run node scripts/sync-plugin-protocol.mjs`,
    );
  }
});
