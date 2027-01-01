import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createECDH, randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const home = mkdtempSync(join(tmpdir(), 'ct-push-'));
process.env.CARETAKER_HOME = home;

import { after, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import type { ChatMark, OpenTask } from 'webview-ui/bridge';
import { loadPushState } from '../../store/json.js';
import { PushNotices, SETTLE_MS, parseSubscriber, pushToAll, registerPush, subscribe, unsubscribe } from './push.js';
import { createApp } from './server.js';

after(() => rmSync(home, { recursive: true, force: true }));

const device = (name: string, language?: string) => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { endpoint: `https://push.example/${name}`, keys: { p256dh: ecdh.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') }, ...(language ? { language } : {}) };
};

test('only a push subscription is taken', () => {
  const ok = device('x', 'it');
  assert.deepEqual(parseSubscriber({ ...ok, expirationTime: null }), ok);
  assert.equal(parseSubscriber(null), null);
  assert.equal(parseSubscriber({ ...ok, endpoint: 'http://192.168.0.1/' }), null);
  assert.equal(parseSubscriber({ ...ok, endpoint: 'nowhere' }), null);
  assert.equal(parseSubscriber({ ...ok, keys: {} }), null);
  assert.equal(parseSubscriber({ ...ok, language: '<b>' })?.language, undefined);
});

test('the key is made once, kept encrypted, and survives concurrent first calls', async () => {
  const app = new Hono();
  registerPush(app);
  const ask = async () => ((await (await app.request('/api/push')).json()) as any).publicKey;
  const [a, b] = await Promise.all([ask(), ask()]);
  assert.equal(a, b);
  assert.equal(Buffer.from(a, 'base64url').length, 65);
  const file = join(home, 'push.json');
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, 'utf8'))), ['publicKey', 'privateKey', 'subscribers']);
  assert.ok(JSON.parse(readFileSync(file, 'utf8')).privateKey.length > 43);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('every device is told in its language, and one that is gone is forgotten', async () => {
  await Promise.all([subscribe(device('en')), subscribe(device('it', 'it')), subscribe(device('gone'))]);
  await subscribe(device('en')); // again: not twice
  const sent: Record<string, any> = {};
  mock.method(console, 'warn', () => {});
  const send = (async (to: any, payload: string, options: any) => {
    if (to.endpoint.endsWith('gone')) throw Object.assign(new Error('x'), { statusCode: 410, body: '' });
    sent[to.endpoint.split('/').pop()] = JSON.parse(payload);
    assert.equal(Buffer.from(options.vapidDetails.privateKey, 'base64url').length, 32);
    assert.match(options.topic, /^[\w-]{32}$/);
  }) as any;
  await pushToAll((texts) => ({ id: 'c', title: 'T', body: texts.confirm }), send);
  mock.restoreAll();
  assert.equal(sent.en.body, 'Waiting for your confirmation');
  assert.equal(sent.it.body, 'Aspetta una tua conferma');
  assert.deepEqual((await loadPushState())!.subscribers.map((s) => s.endpoint.split('/').pop()).sort(), ['en', 'it']);

  // The language chosen in the settings wins.
  writeFileSync(join(home, 'caretaker.json'), JSON.stringify({ port: 1, providers: [], language: 'it' }));
  await pushToAll((texts) => ({ id: 'c', title: 'T', body: texts.confirm }), send);
  assert.equal(sent.en.body, 'Aspetta una tua conferma');
  await unsubscribe('https://push.example/it');
  assert.equal((await loadPushState())!.subscribers.length, 1);
});

test('told: what wants the user from now on, still does after a moment, and is not on screen', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  let marks: Record<string, ChatMark> = { old: 'unread', a: 'working', b: 'working' };
  const onScreen = new Set<string>();
  const told: string[] = [];
  const notices = new PushNotices(() => marks, (id) => onScreen.has(id), (id, mark, task) => void told.push(`${id} ${mark}${task ? ` ${task.title}` : ''}`));
  const turn = (next: Record<string, ChatMark>, wait = SETTLE_MS) => {
    marks = next;
    notices.changed();
    mock.timers.tick(wait);
    return told.splice(0);
  };
  const task = (more: Partial<OpenTask>) => ({ id: 's-1', title: 'Fix', mark: 'working', ...more }) as OpenTask;
  assert.deepEqual(turn(marks), []); // the tasks are not known yet
  notices.tasksChanged([task({})]);
  assert.deepEqual(turn(marks), []);
  assert.deepEqual(turn({ ...marks, a: 'confirm' }), ['a confirm']);
  assert.deepEqual(turn(marks), []);
  // Answered at once.
  assert.deepEqual(turn({ ...marks, b: 'confirm' }, 1000), []);
  assert.deepEqual(turn({ ...marks, b: 'working' }), []);
  onScreen.add('b');
  assert.deepEqual(turn({ ...marks, b: 'confirm' }), []);
  // Other changes meanwhile do not delay or double it.
  assert.deepEqual(turn({ ...marks, a: 'failed' }, 2000), []);
  assert.deepEqual(turn({ ...marks, c: 'working' }, 1000), ['a failed']);
  notices.tasksChanged([task({ mark: 'confirm' }), task({ id: 's-2', mark: 'unread', fromChat: true })]);
  mock.timers.tick(SETTLE_MS);
  assert.deepEqual(told, ['task:s-1 confirm Fix']);
  mock.timers.reset();
});

test('the files of the installable page', async (t) => {
  const app = createApp({ webPort: 1, host: '127.0.0.1' } as any);
  const res = await app.request('/manifest.webmanifest');
  if (!res.ok) return t.skip('webview-ui is not built');
  const manifest = (await res.json()) as any;
  for (const { src, type } of manifest.icons) assert.equal((await app.request(src)).headers.get('content-type'), type);
  assert.equal((await app.request('/sw.js')).headers.get('content-type'), 'text/javascript');
});
