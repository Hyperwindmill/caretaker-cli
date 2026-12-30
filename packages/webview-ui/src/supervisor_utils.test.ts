import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentConfig, ProviderConfig } from 'caretaker-types';
import { fromOwnChoice, judges, ownChoice, supervisorConfig } from './supervisor_utils.js';

test('an agent\'s own choice survives the form; no choice leaves nothing', () => {
  for (const s of [{ enabled: false }, { enabled: true, agentId: '' }, { agentId: 'a1' }]) {
    assert.deepEqual(fromOwnChoice(ownChoice(s)), { supervisor: s });
  }
  assert.deepEqual(fromOwnChoice(ownChoice(undefined)), {});
});

test('the general settings leave out what is not set', () => {
  assert.equal(supervisorConfig({ enabled: false, agentId: '', rules: ' ' }), undefined);
  assert.deepEqual(supervisorConfig({ enabled: true, agentId: 'a', rules: ' ok ' }), { enabled: true, agentId: 'a', rules: 'ok' });
});

test('only agents on a model called over HTTP can judge', () => {
  const providers = [{ name: 'h', endpoint: '' }, { name: 'c', type: 'claude-code', endpoint: '' }, { name: 'x', type: 'acp', endpoint: '' }] as ProviderConfig[];
  const agents = ['h', 'c', 'x', 'gone'].map((provider) => ({ id: provider, provider })) as AgentConfig[];
  assert.deepEqual(judges(agents, providers).map((a) => a.id), ['h']);
});
