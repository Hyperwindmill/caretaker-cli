import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const home = mkdtempSync(path.join(tmpdir(), 'ct-search-'));
process.env.CARETAKER_HOME = home;

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { excerpt, searchMessages, searchWords } from './search.js';
import { appendMessage, assistantMessage, createSession, toolMessage, userMessage } from './store.js';

after(() => rmSync(home, { recursive: true, force: true }));

const find = (text: string, query: string) => excerpt(text, searchWords(query));

test('the excerpt keeps the letters of the text, whatever accents and case were typed', () => {
  assert.deepEqual(find('Perché la città è lenta?', 'CITTA'), { before: 'Perché la ', hit: 'città', after: ' è lenta?' });
  assert.deepEqual(find('Perche\u0301 no', 'perché'), { before: '', hit: 'Perche\u0301', after: ' no' });
  assert.deepEqual(find('the **slow** `route`', 'slow'), { before: 'the ', hit: 'slow', after: ' route' });
  assert.deepEqual(find('🚀 é🚀 deploy', 'deploy'), { before: '🚀 é🚀 ', hit: 'deploy', after: '' });
});

test('every word must be there; the excerpt is around the first one', () => {
  assert.equal(find('the orders route', 'orders invoices'), null);
  assert.equal(find('the orders route', 'route orders')?.hit, 'orders');
  const long = find(`${'a '.repeat(100)}needle\n\n  x ${'b '.repeat(100)}`, 'needle')!;
  assert.match(long.before, /^…(a )+$/);
  assert.match(long.after, /^ x (b )*b?…$/);
});

test('finds the last message of each conversation, not the results of the tools', async () => {
  const chat = async (id: string, agentId: string, extra = {}) => createSession({ id, agentId, title: id, workingDir: '', ...extra });
  const one = await chat('one', 'dev');
  await appendMessage(one, userMessage('where is the parser?', { createdAt: '2027-01-01T10:00:00.000Z' }));
  await appendMessage(one, assistantMessage([{ type: 'text', text: 'The parser is here' }], undefined, { createdAt: '2027-01-01T10:01:00.000Z' }));
  await appendMessage(one, toolMessage('c', 'parser parser secret'));
  const task = await chat('task', 'dev', { taskId: 't-1' });
  await appendMessage(task, userMessage('parser'));
  const other = await chat('other', 'gone');
  await appendMessage(other, userMessage('parser'));

  assert.deepEqual(await searchMessages(['dev'], 'parser'), {
    matches: [{ agentId: 'dev', id: 'one', before: 'The ', hit: 'parser', after: ' is here', at: '2027-01-01T10:01:00.000Z' }],
    more: false,
  });
  assert.deepEqual((await searchMessages(['dev'], 'secret')).matches, []);
  assert.deepEqual((await searchMessages(['dev'], '  ')).matches, []);
});
