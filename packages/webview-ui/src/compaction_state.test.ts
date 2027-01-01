import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentConfig } from 'caretaker-types';
import type { CompactionStatus, ContextUsage } from './bridge.js';
import { chatReducer, initialChatState } from './chat_state.js';
import { compactCommand, deadAgents, meterOf, settingFrom, withCompact } from './compaction_state.js';

const usage = (lastTokens: number, contextWindow: number | null, c?: Partial<CompactionStatus>): ContextUsage => ({
  lastTokens,
  contextWindow,
  percent: contextWindow && Math.round((lastTokens / contextWindow) * 100),
  ...(c ? { compaction: { mode: 'percent', value: 40, at: null, own: false, model: 'm', ...c } } : {}),
});

test('the bar: fill, mark and colour', () => {
  assert.deepEqual(meterOf(usage(50_000, 200_000, { at: 80_000 })), { fill: 25, tick: 40, tone: '', dead: false });
  assert.equal(meterOf(usage(75_000, 200_000, { at: 80_000 })).tone, 'warning');
  assert.deepEqual(meterOf(usage(50_000, null, { mode: 'tokens', at: 100_000 })), { fill: 50, tick: null, tone: '', dead: false });
  assert.deepEqual(meterOf(usage(50_000, null, {})), { fill: null, tick: null, tone: '', dead: true });
  assert.equal(meterOf(usage(190_000, 200_000, { mode: 'off' })).tone, 'danger');
  assert.equal(meterOf(usage(190_000, 200_000, { mode: 'agent' })).tone, 'warning');
});

test('what is typed becomes a setting, or nothing', () => {
  assert.deepEqual(settingFrom('percent', '40'), { mode: 'percent', value: 40 });
  assert.deepEqual(settingFrom('tokens', '120'), { mode: 'tokens', value: 120_000 });
  for (const wrong of ['', '5', '95', 'x']) assert.equal(settingFrom('percent', wrong), null);
});

test('the agents left out by a percentage of an unknown window', () => {
  const agents = [
    { id: 'known' },
    { id: 'unknown' },
    { id: 'own', compaction: { mode: 'tokens', value: 50_000 } },
    { id: 'external' },
  ] as AgentConfig[];
  const windows = { known: 200_000, unknown: null, own: null };
  assert.deepEqual(deadAgents({}, agents, windows).map((a) => a.id), ['unknown']);
  assert.deepEqual(deadAgents({ compaction: { mode: 'tokens', value: 50_000 } }, agents, windows), []);
});

test('/compact: only the command itself, and a plugin of that name wins', () => {
  assert.equal(compactCommand('/compact'), '');
  assert.equal(compactCommand(' /compact the port '), 'the port');
  assert.equal(compactCommand('/compactor'), null);
  assert.equal(compactCommand('what is /compact'), null);
  const texts = { description: 'd', argumentHint: 'a' };
  const now = usage(1, null, { now: true });
  assert.equal(withCompact([], now, texts).entries?.length, 1);
  assert.equal(withCompact([], usage(1, null, {}), texts).ours, false);
  assert.equal(withCompact([{ kind: 'command', name: 'compact', source: 'mine' }], now, texts).ours, false);
});

test('the line in the thread: while it runs, when it is done, when the run stops', () => {
  const info = { kind: 'summary' as const, before: 10, after: 2 };
  const started = chatReducer(initialChatState, { kind: 'compaction', event: { state: 'started' } });
  assert.deepEqual(started.items.map((i) => i.kind), ['compaction']);
  const done = chatReducer(started, { kind: 'compaction', event: { state: 'done', info, note: 'N' } });
  assert.equal(done.items.length, 1);
  assert.equal(done.items[0]!.kind === 'compaction' && done.items[0]!.info, info);
  assert.equal(chatReducer(started, { kind: 'done' }).items.length, 0);
  assert.equal(chatReducer(done, { kind: 'done' }).items.length, 1);
  const failed = chatReducer(started, { kind: 'compaction', event: { state: 'failed', error: 'x', stopped: false } });
  assert.deepEqual(failed.items.map((i) => i.kind), ['notice']);
  const loaded = chatReducer(initialChatState, {
    kind: 'load-history',
    messages: [{ id: '1', role: 'compaction', content: 'N', compaction: info, createdAt: '2027-01-01T00:00:00Z' }],
  });
  assert.equal(loaded.items[0]!.kind, 'compaction');
});
