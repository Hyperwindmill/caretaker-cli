import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bulkSet,
  externalRunnerFields,
  setMode,
  stateFromAgent,
  toAgentFields,
  type PolicyState, CANVAS_POLICY, TERMINAL_POLICY, chatToolModes, WAKE_POLICY, withChatTools } from './tool_policy.js';

const A = '0b12b0d0-7c15-4177-8544-9960a72ca8cc';
const B = 'bfa8ce11-84ba-4b17-8415-66105b602b32';
const BUILTIN = ['read_file', 'bash', 'mcp__task__*'];

test('stateFromAgent: allow and ask; individual builtin-namespace entries stay individual', () => {
  const s = stateFromAgent(
    ['read_file', 'bash', 'mcp__email__email_read', `mcp__${A}__x`],
    ['bash', `mcp__${A}__x`],
  );
  assert.deepEqual(s, {
    read_file: 'allow',
    bash: 'ask',
    mcp__email__email_read: 'allow',
    [`mcp__${A}__x`]: 'ask',
  });
});

test('an individual builtin-namespace pick is saved as is, never widened to the namespace', () => {
  const builtin = [...BUILTIN, 'mcp__email__*'];
  const state = stateFromAgent(['mcp__email__email_read'], []);
  const out = toAgentFields(state, {
    builtinTools: builtin,
    displayedServers: [],
    previous: { allowedTools: ['mcp__email__email_read'], confirmTools: [], mcpServers: [] },
  });
  assert.deepEqual(out.allowedTools, ['mcp__email__email_read']);
});

test('wildcard wins over individual entries', () => {
  const s = stateFromAgent([`mcp__${A}__*`, `mcp__${A}__x`], [`mcp__${A}__x`]);
  assert.deepEqual(s, { [`mcp__${A}__*`]: 'allow' });
});

test('setMode: turning a server wildcard on clears that server only', () => {
  const s: PolicyState = { [`mcp__${A}__x`]: 'allow', [`mcp__${B}__y`]: 'ask' };
  assert.deepEqual(setMode(s, `mcp__${A}__*`, 'ask'), {
    [`mcp__${A}__*`]: 'ask',
    [`mcp__${B}__y`]: 'ask',
  });
  assert.deepEqual(setMode(s, `mcp__${A}__x`, 'off'), { [`mcp__${B}__y`]: 'ask' });
});

test('bulk applies to visible enabled cells', () => {
  const s: PolicyState = { read_file: 'allow', bash: 'off' };
  assert.deepEqual(bulkSet(s, ['bash'], 'ask'), { read_file: 'allow', bash: 'ask' });
  // A wildcard in the same batch still wins over the individual cells.
  const both = bulkSet({}, [`mcp__${A}__x`, `mcp__${A}__*`], 'allow');
  assert.deepEqual(both, { [`mcp__${A}__*`]: 'allow' });
});

test('toAgentFields: builtins and displayed servers come from state; a server with all off is unmounted', () => {
  const out = toAgentFields(
    { read_file: 'allow', bash: 'ask', [`mcp__${A}__x`]: 'ask', [`mcp__${B}__*`]: 'off' },
    {
      builtinTools: BUILTIN,
      displayedServers: [A, B],
      previous: { allowedTools: [`mcp__${B}__*`, 'gone_tool'], confirmTools: [], mcpServers: [B] },
    },
  );
  assert.deepEqual(out, {
    allowedTools: ['read_file', 'bash', `mcp__${A}__x`],
    confirmTools: ['bash', `mcp__${A}__x`],
    mcpServers: [A],
  });
});

test('toAgentFields: a server the picker does not show passes through unchanged', () => {
  const out = toAgentFields(
    { read_file: 'allow' },
    {
      builtinTools: BUILTIN,
      displayedServers: [A],
      previous: {
        allowedTools: ['read_file', `mcp__${B}__y`],
        confirmTools: [`mcp__${B}__y`],
        mcpServers: [B],
      },
    },
  );
  assert.deepEqual(out, {
    allowedTools: ['read_file', `mcp__${B}__y`],
    confirmTools: [`mcp__${B}__y`],
    mcpServers: [B],
  });
});

test('fetch error keeps per-tool entries', () => {
  // The server's tool list never arrived; its entries live in state anyway.
  const state = stateFromAgent([`mcp__${A}__x`], []);
  const out = toAgentFields(state, {
    builtinTools: BUILTIN,
    displayedServers: [A],
    previous: { allowedTools: [`mcp__${A}__x`], confirmTools: [], mcpServers: [A] },
  });
  assert.deepEqual(out.allowedTools, [`mcp__${A}__x`]);
  assert.deepEqual(out.mcpServers, [A]);
});

test('externalRunnerFields: drops entries of servers no longer mounted', () => {
  const out = externalRunnerFields(
    {
      allowedTools: ['read_file', `mcp__${A}__*`, `mcp__${B}__*`],
      confirmTools: [`mcp__${A}__*`],
    },
    [B],
    [A, B],
  );
  assert.deepEqual(out, { allowedTools: ['read_file', `mcp__${B}__*`], confirmTools: [] });
});

test("a plugin's tool that cannot be offered here is kept", () => {
  const previous = { allowedTools: ['ext__pets__pose', 'read_file'], confirmTools: ['ext__pets__pose'], mcpServers: [] };
  const state = stateFromAgent(previous.allowedTools, previous.confirmTools);
  const save = (builtinTools: string[], s = state) => toAgentFields(s, { builtinTools, displayedServers: [], previous });
  assert.deepEqual(save(['read_file']).allowedTools, ['read_file', 'ext__pets__pose']);
  assert.deepEqual(save(['read_file']).confirmTools, ['ext__pets__pose']);
  assert.deepEqual(save(['read_file', 'ext__pets__pose'], setMode(state, 'ext__pets__pose', 'off')).allowedTools, ['read_file']);
});

test('the canvases: kept where they cannot be offered, one mode for an external agent', () => {
  const previous = { allowedTools: [CANVAS_POLICY], confirmTools: [CANVAS_POLICY], mcpServers: [] };
  const state = stateFromAgent(previous.allowedTools, previous.confirmTools);
  const saved = toAgentFields(state, { builtinTools: ['read_file'], displayedServers: [], previous });
  assert.deepEqual([saved.allowedTools, saved.confirmTools], [[CANVAS_POLICY], [CANVAS_POLICY]]);

  const external = { allowedTools: ['read_file', 'mcp__canvas__canvas_read'], confirmTools: [] };
  assert.deepEqual(withChatTools(external, {}).allowedTools, ['read_file']);
  const modes = { [CANVAS_POLICY]: 'ask', [WAKE_POLICY]: 'allow', [TERMINAL_POLICY]: 'off' } as const;
  const both = withChatTools(external, modes);
  assert.deepEqual(both, { allowedTools: ['read_file', CANVAS_POLICY, WAKE_POLICY], confirmTools: [CANVAS_POLICY] });
  assert.deepEqual(chatToolModes(both.allowedTools, both.confirmTools), modes);
});
