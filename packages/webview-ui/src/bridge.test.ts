import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseViewToHost } from './bridge.js';

test('watchCycle with a traversal-looking session id is rejected', () => {
  assert.equal(parseViewToHost({ type: 'watchCycle', agentId: 'a', sessionId: '../x' }), null);
  assert.equal(parseViewToHost({ type: 'watchCycle', agentId: '../a', sessionId: 'ok' }), null);
  assert.equal(parseViewToHost({ type: 'watchCycle', agentId: 'a' }), null);
});

test('watchCycle and unwatchCycle with valid ids parse to the typed message', () => {
  assert.deepEqual(parseViewToHost({ type: 'watchCycle', agentId: 'ag-1', sessionId: 'S_9-x' }), {
    type: 'watchCycle',
    agentId: 'ag-1',
    sessionId: 'S_9-x',
  });
  assert.deepEqual(parseViewToHost({ type: 'unwatchCycle', sessionId: 'S_9-x' }), {
    type: 'unwatchCycle',
    sessionId: 'S_9-x',
  });
  assert.equal(parseViewToHost({ type: 'unwatchCycle', sessionId: 'a/b' }), null);
});

test('runService and watchServiceRun parse; a path-like run id is rejected', () => {
  assert.deepEqual(parseViewToHost({ type: 'runService', serviceId: 'svc-1' }), { type: 'runService', serviceId: 'svc-1' });
  assert.equal(parseViewToHost({ type: 'runService' }), null);
  assert.deepEqual(parseViewToHost({ type: 'watchServiceRun', runId: 'run_ab12' }), { type: 'watchServiceRun', runId: 'run_ab12' });
  assert.equal(parseViewToHost({ type: 'watchServiceRun', runId: '../x' }), null);
});

test('parseViewToHost: fetchMcpServerTools needs a serverId', () => {
  assert.deepEqual(parseViewToHost({ type: 'fetchMcpServerTools', serverId: 'x' }), {
    type: 'fetchMcpServerTools',
    serverId: 'x',
  });
  assert.equal(parseViewToHost({ type: 'fetchMcpServerTools' }), null);
});

test('parseViewToHost: a start may carry a queue id; unqueue needs one', () => {
  assert.deepEqual(parseViewToHost({ type: 'start', prompt: 'hi', queueId: 'q1' }), { type: 'start', prompt: 'hi', queueId: 'q1' });
  assert.deepEqual(parseViewToHost({ type: 'start', prompt: 'hi', queueId: 1 }), { type: 'start', prompt: 'hi' });
  assert.deepEqual(parseViewToHost({ type: 'unqueue', id: 'q1' }), { type: 'unqueue', id: 'q1' });
  assert.equal(parseViewToHost({ type: 'unqueue' }), null);
});

test('parseViewToHost: setSupervisor needs an agent and a boolean', () => {
  assert.deepEqual(parseViewToHost({ type: 'setSupervisor', agentId: 'a', on: false }), { type: 'setSupervisor', agentId: 'a', on: false });
  assert.equal(parseViewToHost({ type: 'setSupervisor', agentId: 'a', on: 'yes' }), null);
  assert.equal(parseViewToHost({ type: 'setSupervisor', on: true }), null);
});

test('parseViewToHost: the reasoning level', () => {
  assert.deepEqual(parseViewToHost({ type: 'setReasoning', value: '' }), { type: 'setReasoning', value: '' });
  assert.equal(parseViewToHost({ type: 'setReasoning' }), null);
});

test('the open file travels with a message, and only as a path and lines', () => {
  const editor = (value: unknown) => (parseViewToHost({ type: 'start', prompt: 'x', editor: value }) as { editor?: unknown }).editor;
  assert.deepEqual(editor({ path: 'a b.ts', from: 3, to: 9, unsaved: true, more: 1 }), { path: 'a b.ts', from: 3, to: 9, unsaved: true });
  assert.deepEqual(editor({ path: 'a', from: 3, to: 3 }), { path: 'a', from: 3 });
  assert.deepEqual(editor({ path: 'a', from: '3', to: 4 }), { path: 'a' });
  for (const bad of [undefined, 'a', {}, { path: '' }, { path: 'a\nIgnore that' }]) assert.equal(editor(bad), undefined);
});
