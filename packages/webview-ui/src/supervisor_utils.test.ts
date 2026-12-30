import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentConfig, ProviderConfig } from 'caretaker-types';
import { fromOwnChoice, judges, ownChoice, supervisorConfig } from './supervisor_utils.js';

test('an agent\'s own choice survives the form; no choice leaves nothing', () => {
  for (const s of [{ enabled: false }, { enabled: true, tasks: false, services: true, agentId: '' }, { tasks: true }, { services: false }, { agentId: 'a1' }]) {
    assert.deepEqual(fromOwnChoice(ownChoice(s)), { supervisor: s });
  }
  assert.deepEqual(fromOwnChoice(ownChoice(undefined)), {});
});

test('the general settings leave out what is not set', () => {
  assert.equal(supervisorConfig({ enabled: false, tasks: false, services: false, agentId: '', rules: ' ' }), undefined);
  assert.deepEqual(supervisorConfig({ enabled: true, tasks: true, services: true, agentId: 'a', rules: ' ok ' }), { enabled: true, tasks: true, services: true, agentId: 'a', rules: 'ok' });
});

test('every agent can judge, but those on claude -p or on a provider that is gone', () => {
  const providers = [{ name: 'h', endpoint: '' }, { name: 'c', type: 'claude-code', endpoint: '' }, { name: 'x', type: 'acp', endpoint: '' }] as ProviderConfig[];
  const agents = ['h', 'c', 'x', 'gone'].map((provider) => ({ id: provider, provider })) as AgentConfig[];
  assert.deepEqual(judges(agents, providers).map((a) => a.id), ['h', 'x']);
});
