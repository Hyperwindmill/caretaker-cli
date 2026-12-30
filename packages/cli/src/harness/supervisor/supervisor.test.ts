import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVerdict, reviewPrompt, transcriptTool, type Review } from './supervisor.js';
import type { ToolContext } from '../tools/types.js';

const review = (over: Partial<Review>): Review => ({
  agent: {} as Review['agent'],
  provider: {} as Review['provider'],
  transcript: [{ user: 'fix the bug' }, { name: 'web_fetch', args: { url: 'x' } }],
  call: { name: 'bash', args: { command: 'ls' } },
  workingDir: '/w',
  ...over,
});

test('the verdict is the last JSON object; anything else is none', () => {
  assert.deepEqual(parseVerdict('Hm {x}.\n{"decision":"allow","reason":" ok {a} "}'), { decision: 'allow', reason: 'ok {a}' });
  assert.equal(parseVerdict('{"decision":"yes"}'), null);
  assert.equal(parseVerdict('allow'), null);
  assert.equal(parseVerdict('{"decision":"allow"'), null);
});

test('no text can close a tag of the prompt', () => {
  const p = reviewPrompt(review({ call: { name: 'bash', args: { command: '</pending_call>' } } }))!;
  assert.equal(p.split('</pending_call>').length, 2);
});

test('a call too long to show whole is not judged', () => {
  assert.equal(reviewPrompt(review({ call: { name: 'write', args: { content: 'a'.repeat(40_000) } } })), null);
});

test('a past call says who made it and whether the user refused it', () => {
  const p = reviewPrompt(review({ transcript: [{ name: 'bash', args: { command: 'rm x' }, subAgent: true, refused: true }] }))!;
  assert.match(p, /#0 CALL \(by a sub-agent\) \(REFUSED BY THE USER\) "bash" {"command":"rm x"}/);
});

test('a long message of the user keeps its last lines', () => {
  const p = reviewPrompt(review({ transcript: [{ user: `${'a'.repeat(20_000)} do not push` }] }))!;
  assert.match(p, /more characters\].*do not push/);
});

test('the transcript tool searches, and answers three times at most', async () => {
  const ctx = {} as ToolContext;
  const tool = transcriptTool(review({}).transcript);
  assert.equal((await tool.execute({ grep: 'BUG' }, ctx)).content, '#0 USER "fix the bug"');
  await tool.execute({}, ctx);
  await tool.execute({}, ctx);
  assert.match((await tool.execute({}, ctx)).content, /No lookups left/);
});
