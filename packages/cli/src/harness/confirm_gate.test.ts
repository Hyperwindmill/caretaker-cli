import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConfirmGateState } from './confirm_gate.js';

test('native/claude-code: asks only for names in confirmTools; always removes the name', () => {
  const gate = new ConfirmGateState('openai', ['bash', 'write']);
  assert.equal(gate.needsAsk('read_file'), false);
  assert.equal(gate.needsAsk('bash'), true);
  gate.remember('bash', 'always');
  assert.equal(gate.needsAsk('bash'), false);
  assert.equal(gate.needsAsk('write'), true); // untouched
});

test("native: 'once' and 'reject' do not change future asks", () => {
  const gate = new ConfirmGateState('openai', ['bash']);
  gate.remember('bash', 'once');
  gate.remember('bash', 'reject');
  assert.equal(gate.needsAsk('bash'), true);
});

test('acp: every request asks — the agent already decided it was worth asking', () => {
  const gate = new ConfirmGateState('acp', []); // confirmTools is empty for acp agents
  assert.equal(gate.needsAsk('Bash'), true);
  assert.equal(gate.needsAsk('anything-else'), true);
});

test("acp: 'always' suppresses future asks for that name only", () => {
  const gate = new ConfirmGateState('acp', []);
  gate.remember('Bash', 'always');
  assert.equal(gate.needsAsk('Bash'), false);
  assert.equal(gate.needsAsk('Edit'), true);
  gate.remember('Edit', 'once');
  assert.equal(gate.needsAsk('Edit'), true);
});

test('native: a namespace wildcard in confirmTools asks for every tool it covers', () => {
  const gate = new ConfirmGateState('openai', ['mcp__task__*']);
  assert.equal(gate.needsAsk('mcp__task__task_create'), true);
  assert.equal(gate.needsAsk('read_file'), false);
});

test("native: 'always' under a wildcard stops asking for that tool only", () => {
  const gate = new ConfirmGateState('openai', ['mcp__task__*']);
  gate.remember('mcp__task__task_create', 'always');
  assert.equal(gate.needsAsk('mcp__task__task_create'), false);
  assert.equal(gate.needsAsk('mcp__task__task_delete'), true);
});

test("sub-agent: its own confirmTools ask, even when the chat's agent does not list them", () => {
  const gate = new ConfirmGateState('openai', ['write']);
  const child = [{ providerType: 'openai', confirmTools: ['bash'] }];
  assert.equal(gate.needsAsk('bash'), false);
  assert.equal(gate.needsAsk('bash', child), true);
  assert.equal(gate.needsAsk('write', child), true); // the chat's agent still counts
  assert.equal(gate.needsAsk('read_file', child), false);
  gate.remember('bash', 'always');
  assert.equal(gate.needsAsk('bash', child), false);
});

test('sub-agent: an acp one asks for every request, until always', () => {
  const gate = new ConfirmGateState('openai', []);
  const child = [{ providerType: 'acp', confirmTools: [] }];
  assert.equal(gate.needsAsk('Edit', child), true);
  gate.remember('Edit', 'always');
  assert.equal(gate.needsAsk('Edit', child), false);
});
