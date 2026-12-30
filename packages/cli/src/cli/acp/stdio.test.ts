import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wellFormedStream } from './stdio.js';

test('half an emoji is replaced before a message goes out, a whole one stays', async () => {
  const sent: any[] = [];
  const stream = wellFormedStream({
    readable: new ReadableStream(),
    writable: new WritableStream({ write: (m) => void sent.push(m) }),
  });
  const writer = stream.writable.getWriter();
  const message = (text: string) => ({ jsonrpc: '2.0' as const, method: 'x', params: { text } });
  await writer.write(message('cut \uD83D… whole 🚀'));
  await writer.close();
  assert.deepEqual(sent, [message('cut \uFFFD… whole 🚀')]);
});
