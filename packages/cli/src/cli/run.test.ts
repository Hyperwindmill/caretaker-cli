import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectAgent, parseToolsOverride, applyToolsOverride, runModeExtras } from './run.js';
import type { Tool } from '../harness/tools/types.js';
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

const named = (name: string) => ({ name }) as Tool;

test('runModeExtras: read-only confines every kind of agent and wins over unattended', () => {
  const mode = runModeExtras({ readOnly: true, unattended: true });
  assert.equal(mode.claudeCode?.permissionMode, 'dontAsk');
  assert.ok(mode.claudeCode?.disallowedTools?.includes('Bash'));
  assert.equal(mode.acp?.mode, 'planner');
  const kept = mode.filterTools(['read_file', 'grep', 'write', 'edit', 'bash', 'delete'].map(named));
  assert.deepEqual(kept.map((t) => t.name), ['read_file', 'grep']);
});

test('runModeExtras: sdd lets a read-only run write Markdown and nothing else, and means nothing alone', () => {
  const mode = runModeExtras({ readOnly: true, sdd: true });
  assert.ok(mode.claudeCode?.allowedTools?.includes('Write(**/*.md)'));
  assert.ok(mode.claudeCode?.disallowedTools?.includes('Bash'));
  assert.deepEqual(mode.acp, { mode: 'planner', sdd: true });
  const kept = mode.filterTools(['read_file', 'write', 'edit', 'bash'].map(named));
  assert.deepEqual(kept.map((t) => t.name), ['read_file', 'write', 'edit']);
  assert.ok(!runModeExtras({ readOnly: true }).claudeCode?.allowedTools?.includes('Write(**/*.md)'));
  assert.equal(runModeExtras({ sdd: true, unattended: true }).acp?.mode, 'unattended');
});

test('runModeExtras: a container takes the shell of a writing run, not of a read-only one', () => {
  const docker = { container: 'c1', workdir: '/wt/app' };
  const mode = runModeExtras({ unattended: true, docker });
  assert.equal(mode.dockerContainer, 'c1');
  assert.equal(mode.claudeCode?.permissionMode, 'dontAsk');
  assert.deepEqual(mode.claudeCode?.docker, docker);
  assert.ok(mode.claudeCode?.allowedTools?.includes('Edit(//wt/app/**)'));
  assert.equal(mode.acp?.mode, 'unattended');
  assert.equal(runModeExtras({ docker }).claudeCode?.permissionMode, 'dontAsk');
  const ro = runModeExtras({ readOnly: true, docker });
  assert.equal(ro.dockerContainer, undefined);
  assert.equal(ro.claudeCode?.docker, undefined);
});

test('runModeExtras: unattended lets external runners approve, tools untouched', () => {
  const mode = runModeExtras({ unattended: true });
  assert.equal(mode.claudeCode?.permissionMode, 'bypassPermissions');
  assert.equal(mode.acp?.mode, 'unattended');
  assert.equal(mode.filterTools(['bash'].map(named)).length, 1);
});

test('runModeExtras: neither flag leaves the agent as configured', () => {
  const mode = runModeExtras({});
  assert.equal(mode.claudeCode, undefined);
  assert.equal(mode.acp, undefined);
  assert.equal(mode.filterTools(['bash', 'write'].map(named)).length, 2);
});
