import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessageQueue, chatInputRecord, queuedTaker } from './message_queue.js';
import type { AgentConfig, ProviderConfig } from '../types.js';

const agent = { id: 'a', name: 'A', provider: 'p', model: 'm', systemPrompt: '', allowedTools: [], maxTurns: 5 } as AgentConfig;
const native: ProviderConfig = { name: 'p', endpoint: 'http://x' };
const acp: ProviderConfig = { name: 'p', endpoint: '', type: 'acp' };
const fill = (provider: ProviderConfig, ...texts: string[]) => {
  const q = new MessageQueue(provider);
  texts.forEach((text, i) => q.add({ id: String(i), text }));
  return q;
};
const texts = (batch: { text: string }[]) => batch.map((i) => i.text);

test('everything waiting is taken together; a removed message is not', () => {
  const q = fill(native, 'one', 'two', '/three');
  assert.equal(q.remove('1'), true);
  assert.deepEqual(texts(q.take(true)), ['one', '/three']);
  assert.equal(q.remove('0'), false);
  assert.equal(q.size, 0);
});

test('a command of an external agent goes alone, and never midway', () => {
  const q = fill(acp, 'one', 'two', '/compact', 'three');
  assert.deepEqual(texts(q.take(true)), ['one', 'two']);
  assert.deepEqual(texts(q.take(true)), []);
  assert.deepEqual(texts(q.take(false)), ['/compact']);
  assert.deepEqual(texts(q.take(false)), ['three']);
});

test('messages sent together make one record with all their files', async () => {
  const saved: string[] = [];
  const rec = await chatInputRecord(
    [
      { text: 'one', attachments: [{ name: 'a.txt', mime: 'text/plain', base64: 'YQ==' }] },
      { text: '', attachments: [{ name: 'b.txt', mime: 'text/plain', base64: 'Yg==' }] },
      { text: 'two' },
    ],
    agent,
    native,
    async (data, ext) => `${saved.push(data.toString())}${ext}`,
  );
  assert.equal(rec.content, 'one\n\ntwo');
  assert.equal(rec.expanded, undefined);
  assert.deepEqual(saved, ['a', 'b']);
  assert.deepEqual(rec.attachments?.map((a) => [a.id, a.name]), [['1.txt', 'a.txt'], ['2.txt', 'b.txt']]);
});

test('a batch that cannot be prepared goes back to the queue', async () => {
  const q = fill(native, 'one');
  const sent: unknown[] = [];
  const take = queuedTaker(q, async () => { throw new Error('disk full'); }, (b) => sent.push(b));
  assert.equal(await take(), null);
  assert.equal(q.size, 1);
  assert.deepEqual(sent, []);
});
