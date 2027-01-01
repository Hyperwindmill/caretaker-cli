import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { listenOnDevice, type Heard, type Platform, type Recognizer } from './device_listen.js';

function setup(t: TestContext, platform: Platform, handsFree: boolean, onStart?: (r: Recognizer) => void) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const made: (Recognizer & { calls: string[] })[] = [];
  const ends: Heard[] = [];
  const texts: string[] = [];
  const handle = listenOnDevice({
    create: () => {
      const r: any = { calls: [] };
      r.start = () => (r.calls.push('start'), onStart?.(r));
      r.stop = () => r.calls.push('stop');
      r.abort = () => r.calls.push('abort');
      made.push(r);
      return r;
    },
    platform,
    lang: 'it-IT',
    handsFree,
    onText: (text) => texts.push(text),
    onEnd: (e) => ends.push(e),
  });
  const say = (...texts: string[]) => made.at(-1)!.onresult!({ results: texts.map((transcript) => [{ transcript }]) });
  return { made, ends, texts, handle, say, tick: (ms: number) => t.mock.timers.tick(ms) };
}

test('dictation goes on through pauses until it is stopped', (t) => {
  const s = setup(t, 'other', false);
  assert.equal(s.made[0].continuous, true);
  s.made[0].onstart!();
  s.tick(2000);
  s.say('prima parte', ' seconda');
  s.made[0].onend!();
  s.tick(200);
  assert.equal(s.made.length, 2);
  s.made[1].onstart!();
  s.say('terza');
  s.handle.stop();
  s.made[1].onend!();
  assert.deepEqual(s.ends, [{ text: 'prima parte seconda terza', heard: true }]);
});

test('on Android each phrase is a session of its own', (t) => {
  const s = setup(t, 'android', false);
  assert.equal(s.made[0].continuous, false);
  s.say('ciao', 'ciao a tutti');
  s.made[0].onend!();
  s.tick(200);
  assert.equal(s.made.length, 2);
  s.handle.stop();
  s.made[1].onend!();
  assert.equal(s.ends[0].text, 'ciao a tutti');
});

test('on an iPhone one phrase ends dictation, and a session is not cut when it ends by itself', (t) => {
  const s = setup(t, 'apple', false);
  s.made[0].onstart!();
  s.tick(2000);
  s.say('ciao');
  s.made[0].onend!();
  assert.deepEqual(s.ends, [{ text: 'ciao', heard: true }]);
  assert.deepEqual(s.made[0].calls, ['start']);
});

test('on an iPhone a phrase never marked as final is taken after a while, even without an end', (t) => {
  const s = setup(t, 'apple', true);
  s.made[0].onstart!();
  s.say('ciao');
  // The same text again and again, as an iPhone does while nobody speaks.
  for (let i = 0; i < 17; i++) {
    s.tick(100);
    s.say('ciao');
  }
  assert.deepEqual(s.made[0].calls, ['start']);
  s.tick(100);
  assert.deepEqual(s.made[0].calls, ['start', 'stop']);
  s.tick(1000);
  assert.deepEqual(s.ends, [{ text: 'ciao', heard: true }]);
});

test('an iPhone that begins again after a pause loses nothing, and repeats nothing', (t) => {
  const s = setup(t, 'apple', false);
  s.say('Apri il progetto e');
  s.say('guarda');
  s.say('guarda i test');
  assert.equal(s.texts.at(-1), 'Apri il progetto e guarda i test');
  s.say('Apri il progetto e guarda i test.');
  s.handle.stop();
  s.made[0].onend!();
  assert.equal(s.ends[0].text, 'Apri il progetto e guarda i test.');
});

test('a correction is not taken for a new beginning', (t) => {
  const s = setup(t, 'apple', true);
  s.say('ciao a');
  s.say('Ciao Ada');
  s.say('Ciao');
  s.made[0].onend!();
  assert.equal(s.ends[0].text, 'Ciao');
});

test('a refusal is reported, once', (t) => {
  const s = setup(t, 'apple', true);
  const { onerror, onend } = s.made[0];
  onerror!({ error: 'service-not-allowed' });
  onend!();
  onend!();
  s.tick(60_000);
  assert.deepEqual(s.ends, [{ text: '', heard: false, failed: 'service-not-allowed' }]);
});

test('so is a session that never starts, one that throws, and those that close at once', (t) => {
  const never = setup(t, 'apple', false);
  never.tick(12_000);
  assert.equal(never.ends[0].failed, 'no-start');
  t.mock.timers.reset();

  const throws = setup(t, 'apple', false, () => {
    throw new DOMException('no', 'NotAllowedError');
  });
  assert.equal(throws.ends.length, 0, 'after the call, not inside it');
  throws.tick(0);
  assert.equal(throws.ends[0].failed, 'NotAllowedError');
  t.mock.timers.reset();

  const closes = setup(t, 'other', true);
  for (let i = 0; i < 3; i++) {
    closes.made[i].onerror!({ error: 'aborted' });
    closes.made[i].onend!();
    closes.tick(200);
  }
  assert.equal(closes.ends[0].failed, 'ends');
});

test('a conversation in which nobody speaks ends after ten seconds', (t) => {
  const s = setup(t, 'other', true);
  s.made[0].onstart!();
  s.tick(7000);
  s.made[0].onerror!({ error: 'no-speech' });
  s.made[0].onend!();
  s.tick(200);
  s.made[1].onstart!();
  s.tick(3000);
  assert.deepEqual(s.made[1].calls, ['start', 'stop']);
  s.made[1].onend!();
  assert.deepEqual(s.ends, [{ text: '', heard: false }]);
});

test('after cancel nothing is reported', (t) => {
  const s = setup(t, 'other', false);
  s.handle.cancel();
  s.tick(60_000);
  assert.deepEqual(s.made[0].calls, ['start', 'abort']);
  assert.deepEqual(s.ends, []);
});
