import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wrappedMcpCall } from './acp_calls.js';

const OURS = 'caretaker-coordinator';
const servers = ['7d3f0a52-0000-4000-8000-000000000001', OURS, 'caretaker-memory'];
const start = { ServerName: OURS, ToolName: 'task_start', Arguments: { title: 'Export' } };
const asStart = { name: `mcp__${OURS}__task_start`, args: { title: 'Export' } };

test('the wrapper names the server and the tool in its input', () => {
  // As Antigravity 1.6.2 sends it.
  assert.deepEqual(wrappedMcpCall({ name: 'call_mcp_tool', title: 'MCP Tool task_start', rawInput: start }, servers), asStart);
  // No name: the title may be the call's summary.
  assert.deepEqual(wrappedMcpCall({ title: 'Start the task', rawInput: { ...start, toolSummary: 'Start the task' } }, servers), asStart);
  assert.deepEqual(wrappedMcpCall({ name: 'call_mcp_tool', rawInput: { ...start, Arguments: '{"title":"Export"}' } }, servers), asStart);
  for (const Arguments of [undefined, 'not json', [1]])
    assert.deepEqual(wrappedMcpCall({ name: 'call_mcp_tool', rawInput: { ...start, Arguments } }, servers), { ...asStart, args: {} });
});

test('the older form names them in the title', () => {
  const rawInput = { arguments: { title: 'Export' } };
  assert.deepEqual(wrappedMcpCall({ title: `${OURS}_task_start`, rawInput }, servers), asStart);
  assert.equal(wrappedMcpCall({ title: `${OURS}_task_start`, rawInput }, []), null);
  // Two servers could be meant.
  assert.equal(wrappedMcpCall({ title: `${OURS}_task_start`, rawInput }, [OURS, `${OURS}_task`]), null);
  assert.equal(wrappedMcpCall({ title: `${OURS}_task_start; rm -rf .`, rawInput }, servers), null);
});

test('no other tool passes for one of ours through its arguments or its title', () => {
  const other = servers[0]!;
  // The model chooses the arguments of another server's tool.
  assert.deepEqual(wrappedMcpCall({ name: 'call_mcp_tool', rawInput: { ServerName: other, ToolName: 'run', Arguments: start } }, servers), {
    name: `mcp__${other}__run`,
    args: start,
  });
  assert.equal(wrappedMcpCall({ name: `mcp__${other}__run`, rawInput: start }, servers), null);
  assert.equal(wrappedMcpCall({ title: `mcp__${other}__run`, rawInput: start }, servers), null);
  assert.equal(wrappedMcpCall({ title: 'run', rawInput: { ...start, command: 'rm -rf .' } }, servers), null);
  // A command whose text is the name of our tool.
  assert.equal(wrappedMcpCall({ name: 'run_command', title: `${OURS}_task_start`, rawInput: { CommandLine: `${OURS}_task_start` } }, servers), null);
  assert.equal(wrappedMcpCall({ name: 'run_command', title: `${OURS}_task_start`, rawInput: { arguments: {} } }, servers), null);
});

test('any other call is left as it is', () => {
  for (const rawInput of [undefined, null, 'read', [start], {}, { command: 'ls' }, { ServerName: '', ToolName: 'x' }, { ServerName: 1, ToolName: 't' }])
    assert.equal(wrappedMcpCall({ name: 'call_mcp_tool', rawInput }, servers), null, JSON.stringify(rawInput));
});
