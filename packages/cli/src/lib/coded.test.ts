import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codedError, codedNote, errorFrom, textRefusal } from './coded.js';

test('the English text is complete, with its code and values beside it', () => {
  assert.deepEqual(codedNote('task.autoPaused', { count: 3 }), {
    content: 'Auto-paused: no checklist progress after 3 iterations.',
    code: 'task.autoPaused',
    params: { count: 3 },
  });
  assert.deepEqual(codedError('error.saveConfig', undefined, ' disk full'), {
    error: 'Failed to save config: disk full',
    code: 'error.saveConfig',
  });
});

test('a text from elsewhere gets a code only when it is a known one', () => {
  assert.deepEqual(errorFrom('Token is required.'), { error: 'Token is required.', code: 'error.tokenMissing' });
  assert.deepEqual(errorFrom('boom'), { error: 'boom' });
});

test('a plain text refusal keeps its body and names the message in a header', async () => {
  const known = textRefusal('No transcription model configured.', 400);
  assert.equal(known.status, 400);
  assert.equal(await known.text(), 'No transcription model configured.');
  assert.deepEqual(JSON.parse(decodeURIComponent(known.headers.get('x-caretaker-message')!)), { code: 'error.voiceNoModel' });
  assert.equal(textRefusal('boom', 500).headers.get('x-caretaker-message'), null);
});
