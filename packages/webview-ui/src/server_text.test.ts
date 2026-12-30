import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import i18n, { setLanguage } from './i18n/index.js';
import en from './i18n/locales/en.json' with { type: 'json' };
import { errorOf, refusalOf, serverText } from './server_text.js';

afterEach(() => setLanguage(undefined));

test("the GUI has every text of the server, word for word", async () => {
  const { TEXTS } = await import('../../cli/src/lib/' + 'coded.js');
  const known = Object.entries(en.server).flatMap(([group, texts]) => Object.entries(texts).map(([k, v]) => [`${group}.${k}`, v]));
  assert.deepEqual(Object.fromEntries(known), { ...TEXTS });
});

test('the known part is translated and the rest is kept', () => {
  setLanguage('it');
  assert.equal(
    serverText('Bootstrap failed — task blocked.\n\npnpm: not found', { code: 'task.bootstrapFailed' }),
    `${i18n.t('server.task.bootstrapFailed')}\n\npnpm: not found`,
  );
  assert.match(
    serverText('Auto-paused: no checklist progress after 3 iterations.', { code: 'task.autoPaused', params: { count: 3 } }),
    / 3 /,
  );
});

test('a text without a known code, or worded by another version, is shown as it came', () => {
  setLanguage('it');
  assert.equal(serverText('Anything', {}), 'Anything');
  assert.equal(serverText('Anything', { code: 'task.fromTheFuture' }), 'Anything');
  assert.equal(serverText('It was archived', { code: 'task.archived' }), 'It was archived');
});

test('the errors of both kinds of routes are read', async () => {
  setLanguage('it');
  assert.equal(errorOf({ error: 'Token is required.', code: 'error.tokenMissing' }), i18n.t('server.error.tokenMissing'));
  assert.equal(errorOf({}), undefined);
  const header = encodeURIComponent(JSON.stringify({ code: 'error.voiceBusy', params: { name: 'italian' } }));
  const coded = new Response('An install of italian is already in progress.', { headers: { 'x-caretaker-message': header } });
  assert.equal(await refusalOf(coded), i18n.t('server.error.voiceBusy', { name: 'italian' }));
  assert.equal(await refusalOf(new Response('model not found')), 'model not found');
});
