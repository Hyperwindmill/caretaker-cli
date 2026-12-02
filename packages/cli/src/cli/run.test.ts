import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectAgent, parseToolsOverride, applyToolsOverride } from './run.js';
import type { AgentConfig } from '../types.js';

function agent(name: string): AgentConfig {
  return {
    id: name,
    name,
    systemPrompt: '',
    provider: 'p',
    model: 'm',
    allowedTools: [],
    maxTurns: 5,
  };
}

test('selectAgent: explicit name found', async () => {
  const r = await selectAgent([agent('a'), agent('b')], 'b');
  assert.equal(r.name, 'b');
});

test('selectAgent: explicit name not found → error lists available', async () => {
  await assert.rejects(() => selectAgent([agent('a'), agent('b')], 'x'), /not found.*a, b/);
});

test('selectAgent: no name + single agent auto-picks', async () => {
  const r = await selectAgent([agent('only')], undefined);
  assert.equal(r.name, 'only');
});

test('selectAgent: no name + multiple → error suggests --agent', async () => {
  await assert.rejects(
    () => selectAgent([agent('a'), agent('b')], undefined),
    /multiple agents.*--agent/,
  );
});

test('selectAgent: no name + zero agents → error', async () => {
  await assert.rejects(() => selectAgent([], undefined), /no agents configured/);
});

test('parseToolsOverride: undefined returns null (no override)', () => {
  assert.equal(parseToolsOverride(undefined), null);
});

test('parseToolsOverride: comma-separated with whitespace trim', () => {
  assert.deepEqual(parseToolsOverride('read_file, bash , grep'), ['read_file', 'bash', 'grep']);
});

test('parseToolsOverride: empty string → empty list (means "no tools")', () => {
  assert.deepEqual(parseToolsOverride(''), []);
});

test('parseToolsOverride: trailing comma + empty entries dropped', () => {
  assert.deepEqual(parseToolsOverride('a,b,,'), ['a', 'b']);
});

test('applyToolsOverride: --tools replaces the builtins and keeps the agent MCP server entries', () => {
  const id = '0b12b0d0-7c15-4177-8544-9960a72ca8cc';
  const base = {
    id: 'a', name: 'a', systemPrompt: '', provider: 'p', model: 'm', maxTurns: 30,
    allowedTools: ['bash', `mcp__${id}__*`],
    confirmTools: ['bash'],
    mcpServers: [id],
  };
  assert.deepEqual(applyToolsOverride(base, ['read_file']).allowedTools, ['read_file', `mcp__${id}__*`]);
  // Naming a server entry in --tools takes over the MCP part too.
  assert.deepEqual(applyToolsOverride(base, ['read_file', `mcp__${id}__x`]).allowedTools, [
    'read_file',
    `mcp__${id}__x`,
  ]);
  assert.equal(applyToolsOverride(base, null), base);
});
