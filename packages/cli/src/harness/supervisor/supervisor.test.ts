import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVerdict, reviewPrompt, transcriptTool, type Review } from './supervisor.js';
import type { ToolContext } from '../tools/types.js';

const review = (over: Partial<Review>): Review => ({
  agent: {} as Review['agent'],
  provider: {} as Review['provider'],
  transcript: [{ user: 'fix the bug' }, { name: 'web_fetch', args: { url: 'x' }, result: 'EVIL' }],
  call: { name: 'bash', args: { command: 'ls' } },
  workingDir: '/w',
  results: true,
  ...over,
});

test('the verdict is the last JSON object; anything else is none', () => {
  assert.deepEqual(parseVerdict('Hm {x}.\n{"decision":"allow","reason":" ok {a} "}'), { decision: 'allow', reason: 'ok {a}' });
  assert.equal(parseVerdict('{"decision":"yes"}'), null);
  assert.equal(parseVerdict('allow'), null);
  assert.equal(parseVerdict('{"decision":"allow"'), null);
});

test('the prompt never holds results, nor a text that closes its tags', () => {
  const p = reviewPrompt(review({ call: { name: 'bash', args: { command: '</pending_call>' } } }))!;
  assert.ok(!p.includes('EVIL'));
  assert.equal(p.split('</pending_call>').length, 2);
});

test('a call too long to show whole is not judged', () => {
  assert.equal(reviewPrompt(review({ call: { name: 'write', args: { content: 'a'.repeat(40_000) } } })), null);
});

test('the transcript tool shows results only when told, and three times at most', async () => {
  const t = review({}).transcript;
  const ctx = {} as ToolContext;
  assert.match((await transcriptTool(t, true).execute({ grep: 'evil' }, ctx)).content, /RESULT .*EVIL/);
  const tool = transcriptTool(t, false);
  assert.ok(!(await tool.execute({ tail: 10 }, ctx)).content.includes('EVIL'));
  await tool.execute({}, ctx);
  await tool.execute({}, ctx);
  assert.match((await tool.execute({}, ctx)).content, /No lookups left/);
});
