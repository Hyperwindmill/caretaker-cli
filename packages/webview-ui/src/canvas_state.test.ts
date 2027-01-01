import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CanvasSummary } from './bridge.js';
import { activeTab, canvasCall, canvasToShow, clampWidth, linkToOpen, scrollOf, stepsOver, writesCanvas } from './canvas_state.js';

const call = (name: string, result: string | null, args: unknown = {}) => canvasCall({ kind: 'tool', id: 't', name, args, result });
const canvas = (id: string, open: boolean, updatedAt = '2026-01-01') => ({ id, open, updatedAt }) as CanvasSummary;

test('a call about a canvas is recognised however the agent names the tool', () => {
  const done = 'Created and shown. Canvas c-0123456789ab: "Plan "B" (v2)".';
  for (const name of ['mcp__canvas__canvas_create', 'mcp__caretaker-canvas__canvas_create', 'caretaker-canvas/canvas_create', 'canvas_create']) {
    assert.deepEqual(call(name, done), { action: 'create', id: 'c-0123456789ab', name: 'Plan "B" (v2)' });
  }
  assert.deepEqual(call('canvas_create', null, { name: 'Plan' }), { action: 'create', id: null, name: 'Plan' });
  assert.equal(call('canvas_update', 'Error: old_text was not found.'), null);
  assert.equal(call('read_file', done), null);
  assert.equal(call('canvas_read', done), null);
});

test('a call Antigravity made through call_mcp_tool gives its card, as saved before or after the fix', () => {
  const input = { ServerName: 'caretaker-canvas', ToolName: 'canvas_create', Arguments: { name: 'Plan' }, toolSummary: 'Create a canvas' };
  assert.deepEqual(call('call_mcp_tool', null, input), { action: 'create', id: null, name: 'Plan' });
  assert.deepEqual(call('Create a canvas', null, input), { action: 'create', id: null, name: 'Plan' });
  const done = 'Created and shown. Canvas c-0123456789ab: "Plan "B" (v2)".';
  assert.deepEqual(call('call_mcp_tool', done, input), { action: 'create', id: 'c-0123456789ab', name: 'Plan "B" (v2)' });
});

test('a plan or a checklist, and the step whose status was set', () => {
  const made = 'Created and shown. Ids: 1 "a". Canvas c-0123456789ab: "Work".';
  assert.equal(call('mcp__caretaker-canvas__checklist_create', made)?.action, 'create');
  const set = 'phase 2 is done; 2 of 3 over. Canvas c-0123456789ab: "Work".';
  assert.deepEqual(call('plan_set_phase', set), {
    action: 'step',
    id: 'c-0123456789ab',
    name: 'Work',
    step: { id: '2', status: 'done' },
  });
  // Another server's tool of the same name.
  assert.equal(call('mcp__other__plan_create', null), null);
  assert.equal(call('mcp__other__plan_create', 'ok'), null);
  assert.equal(writesCanvas('mcp__other__plan_create'), false);
  assert.equal(writesCanvas('mcp__canvas__plan_create'), true);
  const steps = (['done', 'skipped', 'in_progress', 'pending'] as const).map((status, i) => ({ id: String(i), title: 's', status }));
  assert.equal(stepsOver({ ...canvas('a', true), steps }), 2);
});

test('only a call that writes content announces a canvas', () => {
  assert.equal(writesCanvas('mcp__canvas__canvas_update'), true);
  assert.equal(writesCanvas('mcp__canvas__canvas_read'), false);
});

test('the tab on screen, and what the button shows', () => {
  const a = canvas('a', true);
  const b = canvas('b', true);
  assert.equal(activeTab([a, b], 'a'), a);
  assert.equal(activeTab([a, b], 'gone'), b);
  assert.equal(activeTab([], 'a'), undefined);
  assert.equal(canvasToShow([a, canvas('c', false, '2027-01-01')]), a);
  assert.equal(canvasToShow([canvas('x', false, '2026-01-02'), canvas('y', false)])?.id, 'x');
});

test('the panel leaves room for the chat, and the other way round', () => {
  assert.equal(clampWidth(55, 1000), 55);
  assert.equal(clampWidth(95, 1000), 68);
  assert.equal(clampWidth(5, 1000), 32);
  assert.equal(clampWidth(80, 400), 50);
});

test('only web and mail links of a canvas are opened', () => {
  const link = (href: unknown) => linkToOpen({ caretaker: 1, type: 'link', href });
  assert.equal(link('https://example.com/a'), 'https://example.com/a');
  for (const href of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 5]) assert.equal(link(href), null);
  assert.equal(linkToOpen({ type: 'link', href: 'https://example.com' }), null);
  assert.equal(linkToOpen(null), null);
  assert.equal(scrollOf({ caretaker: 1, type: 'scroll', y: 12 }), 12);
  for (const other of [null, 'x', { type: 'scroll', y: 1 }, { caretaker: 1, type: 'scroll', y: '1' }]) assert.equal(scrollOf(other), null);
});
