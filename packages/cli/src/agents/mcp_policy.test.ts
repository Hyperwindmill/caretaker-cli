import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  exclusiveServerEntries,
  mountedServers,
  mcpServerOf,
  mcpToolAllowed,
  mcpWildcard,
  normalizeMcpPolicy,
  withoutServerEntries,
} from './mcp_policy.js';
import type { AgentConfig } from '../types.js';

const A = '0b12b0d0-7c15-4177-8544-9960a72ca8cc';
const B = 'bfa8ce11-84ba-4b17-8415-66105b602b32';

function agent(over: Partial<AgentConfig>): AgentConfig {
  return {
    id: 'x',
    name: 'x',
    systemPrompt: '',
    provider: 'p',
    model: 'm',
    allowedTools: [],
    maxTurns: 30,
    ...over,
  };
}

test('mcpServerOf: server entries only, never builtin namespaces', () => {
  assert.equal(mcpServerOf(`mcp__${A}__create_issue`), A);
  assert.equal(mcpServerOf(`mcp__${A}__*`), A);
  assert.equal(mcpServerOf(`mcp__${A.toUpperCase()}__x`), A.toUpperCase());
  assert.equal(mcpServerOf('mcp__task__*'), null);
  assert.equal(mcpServerOf('mcp__task__task_create'), null);
  assert.equal(mcpServerOf('read_file'), null);
});

test('mcpWildcard', () => {
  assert.equal(mcpWildcard(A), `mcp__${A}__*`);
});

test('mcpToolAllowed: exact name or the server wildcard', () => {
  assert.equal(mcpToolAllowed(`mcp__${A}__x`, [`mcp__${A}__x`]), true);
  assert.equal(mcpToolAllowed(`mcp__${A}__x`, [`mcp__${A}__*`]), true);
  assert.equal(mcpToolAllowed(`mcp__${A}__x`, [`mcp__${A}__y`, `mcp__${B}__*`]), false);
  assert.equal(mcpToolAllowed(`mcp__${A}__x`, []), false);
});

test('normalizeMcpPolicy: a mounted server with no entries gets its wildcard', () => {
  const input = agent({ allowedTools: ['read_file'], mcpServers: [A] });
  const out = normalizeMcpPolicy(input);
  assert.deepEqual(out.allowedTools, ['read_file', `mcp__${A}__*`]);
  assert.deepEqual(input.allowedTools, ['read_file'], 'input not mutated');
});

test('normalizeMcpPolicy: an existing allowed or confirm entry means the server is configured', () => {
  const withAllowed = agent({ allowedTools: [`mcp__${A}__foo`], mcpServers: [A] });
  assert.deepEqual(normalizeMcpPolicy(withAllowed).allowedTools, [`mcp__${A}__foo`]);
  const withConfirm = agent({ allowedTools: [], confirmTools: [`mcp__${A}__foo`], mcpServers: [A] });
  assert.deepEqual(normalizeMcpPolicy(withConfirm).allowedTools, []);
});

test('normalizeMcpPolicy: only unconfigured servers are touched', () => {
  const out = normalizeMcpPolicy(agent({ allowedTools: [`mcp__${A}__x`], mcpServers: [A, B] }));
  assert.deepEqual(out.allowedTools, [`mcp__${A}__x`, `mcp__${B}__*`]);
  assert.deepEqual(normalizeMcpPolicy(agent({})).allowedTools, []);
});

test('withoutServerEntries: drops failing server entries, keeps builtins', () => {
  const list = ['read_file', 'mcp__task__*', `mcp__${A}__*`, `mcp__${B}__x`];
  assert.deepEqual(
    withoutServerEntries(list, (id) => id === B),
    ['read_file', 'mcp__task__*', `mcp__${B}__x`],
  );
});

test('normalizeMcpPolicy is idempotent for ids that are not UUIDs', () => {
  const once = normalizeMcpPolicy(agent({ allowedTools: [], mcpServers: ['some-mcp'] }));
  assert.deepEqual(once.allowedTools, ['mcp__some-mcp__*']);
  assert.deepEqual(normalizeMcpPolicy(once).allowedTools, ['mcp__some-mcp__*']);
  assert.equal(mcpToolAllowed('mcp__some-mcp__x', once.allowedTools), true);
});

test('exclusiveServerEntries: the newest choice wins between a wildcard and its tools', () => {
  const prev = [`mcp__${A}__x`, `mcp__${A}__y`, 'read_file'];
  assert.deepEqual(
    exclusiveServerEntries(prev, [...prev, `mcp__${A}__*`]),
    ['read_file', `mcp__${A}__*`],
  );
  const wild = ['read_file', `mcp__${A}__*`];
  assert.deepEqual(exclusiveServerEntries(wild, [...wild, `mcp__${A}__z`]), ['read_file', `mcp__${A}__z`]);
  assert.deepEqual(exclusiveServerEntries(wild, wild), wild);
});

test('mountedServers: shown servers with an entry, plus ids the picker did not show', () => {
  assert.deepEqual(
    mountedServers([`mcp__${A}__x`, 'read_file'], [A, B], [B, 'hidden-id']),
    [A, 'hidden-id'],
  );
});

test('normalizeMcpPolicy tolerates an agent saved without allowedTools', () => {
  const broken = { ...agent({ mcpServers: [A] }), allowedTools: undefined } as unknown as AgentConfig;
  assert.deepEqual(normalizeMcpPolicy(broken).allowedTools, [`mcp__${A}__*`]);
});
