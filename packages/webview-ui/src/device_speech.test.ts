import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviceLanguage, pickVoice, speechPieces, voicesFor, type DeviceVoice } from './device_speech.js';

const voice = (name: string, lang: string, more: Partial<DeviceVoice> = {}): DeviceVoice => ({
  name,
  lang,
  voiceURI: name,
  localService: true,
  default: false,
  ...more,
});

test('a bare language becomes the full tag, the browser’s own one first', () => {
  assert.equal(deviceLanguage('it', ['en-US']), 'it-IT');
  assert.equal(deviceLanguage('en', ['it-IT', 'en-GB']), 'en-GB');
  assert.equal(deviceLanguage('en', ['it-IT']), 'en-US');
  assert.equal(deviceLanguage('pt_BR', []), 'pt-BR');
  assert.equal(deviceLanguage(' ', ['it-IT']), 'it-IT');
  assert.equal(deviceLanguage(undefined, []), 'en-US');
});

test('the voices of the language, the good ones first and none twice', () => {
  const voices = [
    voice('Eddy', 'it-IT'),
    voice('Alice', 'it_IT'),
    voice('Alice', 'it_IT'),
    voice('Google italiano', 'it-IT', { localService: false }),
    voice('Samantha', 'en-US', { default: true }),
    voice('Svizzera', 'it-CH'),
  ];
  assert.deepEqual(voicesFor(voices, 'it-IT').map((v) => v.name), ['Google italiano', 'Alice', 'Svizzera', 'Eddy']);
});

test('the chosen voice, unless this device no longer has it', () => {
  const voices = [voice('Alice', 'it-IT'), voice('Luca', 'it-IT')];
  assert.equal(pickVoice(voices, 'Luca', 'it-IT')?.name, 'Luca');
  assert.equal(pickVoice(voices, 'Gone', 'it-IT')?.name, 'Alice');
  assert.equal(pickVoice(voices, '', 'de-DE'), undefined);
});

test('long text is cut in short pieces, at sentences, and no word is lost', () => {
  const text = `${'Una frase di prova. '.repeat(30)}\n\n${'parola '.repeat(60)}`;
  const pieces = speechPieces(text, 100);
  assert.ok(pieces.every((p) => p.length <= 100));
  assert.ok(pieces[0].endsWith('.'));
  assert.equal(pieces.join(' '), text.trim().split(/\s+/).join(' '));
  assert.deepEqual(speechPieces('Ciao. Come va?'), ['Ciao. Come va?']);
  assert.deepEqual(speechPieces('  \n '), []);
});
