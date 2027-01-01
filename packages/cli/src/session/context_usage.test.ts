import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeContextUsage } from './context_usage.js';
import { __setWindowsForTesting } from '../harness/model_limits.js';
import { __resetContextWindows } from '../harness/context_window.js';

const openai = { type: 'openai' as const, endpoint: 'https://api.openai.com', apiKey: '' };
__setWindowsForTesting({ openai: { 'gpt-4o': 128_000 }, anthropic: { 'claude-x': 200_000 } });
__resetContextWindows();

test('no answer with usage says nothing', async () => {
  assert.equal(await computeContextUsage([{ role: 'user', usage: null }], 'gpt-4o', openai), null);
});

test('the last answer with usage counts, and its reasoning only once', async () => {
  const rows = [
    { role: 'assistant', usage: { input: 100, output: 10 } },
    { role: 'assistant', usage: { input: 1000, output: 500, cacheRead: 500, reasoning: 400 } },
    { role: 'assistant', usage: { input: 0, output: 0 } },
    { role: 'user', usage: null },
  ];
  assert.deepEqual(await computeContextUsage(rows, 'gpt-4o', openai), {
    lastTokens: 2000,
    contextWindow: 128_000,
    percent: 2,
  });
});

test('an unknown model, or none, has no window', async () => {
  const rows = [{ role: 'assistant', usage: { input: 50, output: 0 } }];
  const unknown = { lastTokens: 50, contextWindow: null, percent: null };
  assert.deepEqual(await computeContextUsage(rows, 'mystery', openai), unknown);
  assert.deepEqual(await computeContextUsage(rows, null, openai), unknown);
  assert.deepEqual(await computeContextUsage(rows, 'gpt-4o', null), unknown);
});

test('an ACP agent counts by what it reports, never by the sum of its requests', async () => {
  const acp = { type: 'acp' as const, endpoint: '', apiKey: '' };
  const summed = { role: 'assistant', usage: { input: 900_000, output: 10 } };
  assert.equal(await computeContextUsage([summed], 'm', acp), null);
  assert.deepEqual(await computeContextUsage([{ ...summed, context: { used: 50_000, size: 200_000 } }, summed], 'm', acp), {
    lastTokens: 50_000,
    contextWindow: 200_000,
    percent: 25,
  });
});

test('Claude Code: the window of the model that answered', async () => {
  const provider = { type: 'claude-code' as const, endpoint: '', apiKey: '' };
  const rows = [{ role: 'assistant', model: 'claude-x', usage: { input: 20_000, output: 0 } }];
  assert.equal((await computeContextUsage(rows, '', provider))?.percent, 10);
});
