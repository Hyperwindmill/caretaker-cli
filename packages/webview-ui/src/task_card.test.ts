import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { OpenTask } from './bridge.js';
import type { ChatItem } from './chat_state.js';
import { taskCall, taskNow } from './task_card.js';

const tool = (name: string, result: string | null, args: unknown = {}) => ({ kind: 'tool', id: 'c', name, args, result }) as Extract<ChatItem, { kind: 'tool' }>;

test('finds the task of a call, however the agent names the tool', () => {
  const said = 'Started. Task web-3: "Fix the "Export" button". It is in "planning" and goes on by itself.';
  for (const name of ['mcp__coordinator__task_start', 'mcp__caretaker-coordinator__task_start']) {
    assert.deepEqual(taskCall(tool(name, said)), { action: 'start', id: 'web-3', title: 'Fix the "Export" button' });
  }
  assert.equal(taskCall(tool('mcp__caretaker-coordinator__task_propose_merge', 'Merge proposed. Task web-3: "Export". The user'))?.action, 'merge');
  assert.equal(taskCall(tool('mcp__coordinator__task_send_feedback', 'Feedback sent. Task web-3: "Export". It is in'))?.action, 'message');
  // What follows is not part of the title.
  assert.equal(taskCall(tool('mcp__coordinator__task_message', 'Message sent. Task web-3: "Export". It was "paused".'))?.title, 'Export');
});

test('no card for a refused call, a reading one, or another tool', () => {
  assert.equal(taskCall(tool('mcp__coordinator__task_start', 'Error: title and objective are required.')), null);
  assert.equal(taskCall(tool('mcp__coordinator__task_list', '- web-3 "Export": active')), null);
  assert.equal(taskCall(tool('mcp__task__task_message', 'Task web-3: "Export".')), null);
  assert.deepEqual(taskCall(tool('mcp__coordinator__task_start', null, { title: 'Export' })), { action: 'start', id: null, title: 'Export' });
});

test('a call Antigravity made through call_mcp_tool gives its card, as saved before or after the fix', () => {
  const input = { ServerName: 'caretaker-coordinator', ToolName: 'task_start', Arguments: { title: 'Export' }, toolSummary: 'Start the task' };
  // Saved before the fix: the wrapper as it came, under either name.
  assert.deepEqual(taskCall(tool('call_mcp_tool', null, input)), { action: 'start', id: null, title: 'Export' });
  assert.deepEqual(taskCall(tool('Start the task', null, input)), { action: 'start', id: null, title: 'Export' });
  const said = 'Started. Task web-3: "Export". It is in "planning" and goes on by itself.';
  assert.deepEqual(taskCall(tool('call_mcp_tool', said, input)), { action: 'start', id: 'web-3', title: 'Export' });
  const merge = { ...input, ToolName: 'task_propose_merge', Arguments: { task_id: 'web-3' } };
  assert.deepEqual(taskCall(tool('Propose a merge', 'Merge proposed. Task web-3: "Export". The user', merge)), { action: 'merge', id: 'web-3', title: 'Export' });
  // A wrapper to another server is not the coordinator's.
  assert.equal(taskCall(tool('call_mcp_tool', said, { ...input, ServerName: 'other' })), null);
  assert.equal(taskCall(tool('call_mcp_tool', null, { ServerName: 'caretaker-coordinator', ToolName: 'task_list', Arguments: {} })), null);
});

test('a card shows the task as it is now', () => {
  const call = { action: 'start' as const, id: 'web-3', title: 'Export' };
  const open = { id: 'web-3', title: 'Renamed', status: 'active' } as OpenTask;
  assert.equal(taskNow(call, { tasks: [open], finished: [] })?.title, 'Renamed');
  assert.equal(taskNow(call, { tasks: [], finished: [{ id: 'web-3', projectId: 'web', merged: 'main' }] })?.merged, 'main');
  assert.equal(taskNow(call, { tasks: [], finished: [] }), null);
});
