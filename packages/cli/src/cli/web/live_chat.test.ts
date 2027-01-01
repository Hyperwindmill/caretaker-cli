import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const home = mkdtempSync(join(tmpdir(), 'ct-live-'));
process.env.CARETAKER_HOME = home;

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChatMessage, HostToView } from 'webview-ui/bridge';
import type { AgentConfig } from '../../types.js';
import { __resetFetch, __setFetch } from '../../harness/loop.js';
import type { Tool } from '../../harness/index.js';
import { deleteSession, listForAgent, readSession } from '../../session/index.js';
import { LiveChat, chatMarks, endChat, liveChat, type Watcher } from './live_chat.js';
import { WebSessionController } from './server.js';
import { unreadSaved } from './unread_chats.js';

after(() => {
  __resetFetch();
  rmSync(home, { recursive: true, force: true });
});

const provider = { name: 'p', endpoint: 'http://x/v1' };
const agent: AgentConfig = { id: 'a', name: 'A', systemPrompt: '', provider: 'p', model: 'm', allowedTools: ['act'], confirmTools: ['act'], maxTurns: 5 };
writeFileSync(join(home, 'caretaker.json'), JSON.stringify({ port: 1, providers: [provider] }));
writeFileSync(join(home, 'agents.json'), JSON.stringify([agent]));

/** The model's next answer: `say` streams, `end` or `call` closes it. */
class Answer {
  private out!: ReadableStreamDefaultController<Uint8Array>;
  readonly body = new ReadableStream<Uint8Array>({ start: (c) => void (this.out = c) });
  private send(delta: object, finish_reason: string | null) {
    this.out.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`));
  }
  say(content: string) {
    this.send({ content }, null);
  }
  end() {
    this.send({}, 'stop');
    this.close();
  }
  call(name: string) {
    this.send({ tool_calls: [{ index: 0, id: 'c1', function: { name, arguments: '{}' } }] }, 'tool_calls');
    this.close();
  }
  cut() {
    try {
      this.out.error(new Error('aborted'));
    } catch {
      // It had ended.
    }
  }
  private close() {
    this.out.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
    this.out.close();
  }
}
let asked: Answer[] = [];
let refuse = false;
__setFetch(async (_url, init) => {
  if (refuse) return new Response('no', { status: 400 });
  const answer = new Answer();
  asked.push(answer);
  init.signal?.addEventListener('abort', () => answer.cut());
  return new Response(answer.body);
});

const act: Tool = { name: 'act', description: '', parameters: { type: 'object' }, execute: async () => ({ content: 'ok' }) };
const controller = (sessionId?: string) => new WebSessionController({ agent, provider, tools: [act], workingDir: home, sessionId });

async function until<T>(get: () => T | undefined | false): Promise<T> {
  for (let i = 0; i < 400; i++) {
    const value = get();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('timed out');
}

function window() {
  const got: HostToView[] = [];
  const watch: Watcher = (msg) => void got.push(msg);
  const has = <T extends HostToView['type']>(type: T) => got.find((m) => m.type === type) as Extract<HostToView, { type: T }> | undefined;
  return { got, watch, has };
}
const saved = async (id: string): Promise<ChatMessage[]> =>
  (await readSession('a', id)).messages.map((m) => ({ id: m.id, role: m.role, content: m.content, createdAt: m.createdAt }));

/** A new conversation whose first answer has begun. */
async function begun(prompt: string) {
  asked = [];
  refuse = false;
  const w = window();
  const chat = new LiveChat();
  chat.join(w.watch);
  chat.use(controller(), agent, provider);
  const over = chat.start({ prompt }, w.watch);
  const { sessionId } = await until(() => w.has('sessionCreated'));
  const answer = await until(() => asked[0]);
  return { w, chat, over, id: sessionId, answer };
}

test('a conversation left while its agent works goes on, and is live again when reopened', async () => {
  const { w, chat, over, id, answer } = await begun('hello');
  const [one, two, three] = ['1', '2', '3'].map((n) => n.repeat(40));
  answer.say(one);
  await until(() => w.has('chunk'));
  chat.leave(w.watch);
  const seen = w.got.length;
  answer.say(two);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(w.got.length, seen);

  const back = window();
  assert.equal(liveChat(id), chat);
  chat.join(back.watch);
  await chat.open(back.watch, () => saved(id));
  const { messages, live = [] } = back.has('sessionLoaded')!;
  // The message of this run is saved already: it must come once.
  assert.deepEqual(messages, []);
  assert.deepEqual(live.map(({ msg }) => msg.type), ['userMessage', 'sessionCreated', 'model', 'chunk']);

  answer.say(three);
  answer.end();
  await over;
  const text = [...live.map((e) => e.msg), ...back.got].map((m) => (m.type === 'chunk' ? m.text : '')).join('');
  assert.equal(text, one + two + three);
  // The usage comes on its own, a little later.
  await until(() => back.got.at(-1)?.type === 'contextUsage');
  assert.ok(back.has('done'));
  assert.deepEqual((await saved(id)).map((m) => m.content), ['hello', one + two + three]);

  const idle = window();
  chat.join(idle.watch);
  await chat.open(idle.watch, () => saved(id));
  assert.equal(idle.has('sessionLoaded')!.live, undefined);
  assert.equal(idle.has('sessionLoaded')!.messages.length, 2);
  chat.leave(idle.watch);
  chat.leave(back.watch);
  assert.notEqual(liveChat(id), chat); // nobody needs it any more
});

test('a confirmation waits for whoever opens the conversation', async () => {
  const { w, chat, over, id, answer } = await begun('act');
  answer.call('act');
  await until(() => w.has('permission_request'));
  chat.leave(w.watch);
  const [a, b] = [window(), window()];
  for (const { watch } of [a, b]) {
    chat.join(watch);
    await chat.open(watch, () => saved(id));
  }
  assert.ok(a.has('sessionLoaded')!.live!.some(({ msg }) => msg.type === 'permission_request'));
  chat.answer('c1', 'once');
  assert.ok(b.has('permission_resolved'));
  (await until(() => asked[1])).end();
  await over;
  assert.equal((await saved(id)).find((m) => m.role === 'tool')!.content, 'ok');
  chat.leave(a.watch);
  chat.leave(b.watch);
});

test('a second window writes into the run that is on, and starts none', async () => {
  const { w, chat, over, id, answer } = await begun('first');
  const other = window();
  chat.join(other.watch);
  await chat.open(other.watch, () => saved(id));
  await chat.start({ prompt: 'second' }, other.watch);
  assert.equal(w.has('queued')!.message.prompt, 'second');
  assert.equal(other.has('queued'), undefined);
  assert.equal(asked.length, 1);
  answer.end();
  (await until(() => asked[1])).end();
  await over;
  assert.ok(w.has('queueSent'));
  assert.equal((await saved(id)).filter((m) => m.role === 'user').length, 2);

  // The next one too: it is the same conversation for both.
  const next = chat.start({ prompt: 'third' }, w.watch);
  assert.equal(other.has('userMessage')!.prompt, 'third');
  (await until(() => asked[2])).end();
  await next;
  chat.leave(w.watch);
  chat.leave(other.watch);
});

test('what was queued goes back to one window only', async () => {
  const { w, chat, over, id } = await begun('go');
  const other = window();
  chat.join(other.watch);
  await chat.open(other.watch, () => saved(id));
  void chat.start({ prompt: 'mine', queueId: 'q' }, other.watch);
  chat.abort();
  await over;
  assert.deepEqual(other.has('queueReturned')!.ids, ['q']);
  assert.equal(w.has('queueReturned'), undefined);
  assert.equal(w.has('queueRemoved')!.id, 'q');
  assert.ok(w.has('done') && !w.has('error'));
  chat.leave(w.watch);
  chat.leave(other.watch);
});

test('an error and the unsent messages wait for the next window', async () => {
  const { w, chat, over, id, answer } = await begun('go');
  void chat.start({ prompt: 'later', queueId: 'q' }, w.watch);
  chat.leave(w.watch);
  refuse = true;
  answer.call('nothing');
  await over;
  const back = window();
  assert.equal(liveChat(id), chat);
  chat.join(back.watch);
  await chat.open(back.watch, () => saved(id));
  assert.ok(back.has('error'));
  // Sent with the tool's result, or given back: never lost.
  const sent = (await saved(id)).some((m) => m.content === 'later');
  assert.ok(sent || back.has('queueReturned'));
  chat.leave(back.watch);
  assert.notEqual(liveChat(id), chat);
});

test('deleting a conversation at work ends it for good', async () => {
  const { w, chat, over, id, answer } = await begun('go');
  answer.say('partial');
  chat.leave(w.watch);
  await endChat(id);
  await deleteSession('a', id);
  await over;
  assert.ok(!(await listForAgent('a')).some((s) => s.meta.id === id));
});

test('marks: at work, waiting for an answer, then unread unless somebody was looking', async () => {
  const { w, chat, over, id, answer } = await begun('act');
  assert.equal(chatMarks()[id], 'working');
  answer.call('act');
  await until(() => w.has('permission_request'));
  assert.equal(chatMarks()[id], 'confirm');
  chat.look(w.watch, true);
  chat.leave(w.watch); // whoever leaves looks no more
  chat.answer('c1', 'once');
  assert.equal(chatMarks()[id], 'working');
  (await until(() => asked[1])).end();
  await over;
  assert.equal(chatMarks()[id], 'unread');
  await unreadSaved();
  assert.equal(JSON.parse(readFileSync(join(home, 'unread-chats.json'), 'utf8')).chats[id], 'unread');

  const back = liveChat(id);
  back.join(w.watch);
  back.look(w.watch, true);
  assert.equal(chatMarks()[id], undefined);
  await back.open(w.watch, () => saved(id));
  back.use(controller(id), agent, provider);
  refuse = true;
  await back.start({ prompt: 'again' }, w.watch);
  assert.equal(chatMarks()[id], undefined); // seen as it happened
  back.look(w.watch, false);
  await back.start({ prompt: 'again' }, w.watch);
  assert.equal(chatMarks()[id], 'failed');
  await endChat(id);
  assert.equal(chatMarks()[id], undefined);
});

test('a run the user stopped is not unread', async () => {
  const { chat, over, id } = await begun('go');
  chat.abort();
  await over;
  assert.equal(chatMarks()[id], undefined);
});
