import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const home = mkdtempSync(join(tmpdir(), 'ct-wakes-'));
process.env.CARETAKER_HOME = home;

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { HostToView } from 'webview-ui/bridge';
import { __resetFetch, __setFetch } from '../../harness/loop.js';
import { createSession, readSession } from '../../session/index.js';
import type { Task } from '../../store/db.js';
import type { RequestNow, WakeEvent } from '../../types.js';
import { chatMarks, chatRunning, liveChat } from './live_chat.js';
import { prepareWake } from './server.js';
import { unreadSaved } from './unread_chats.js';
import {
  MAX_AUTO_TURNS, cancelWake, forgetWakes, pendingWakes, taskEvent, taskGoesOn, toldTask, userWrote, wakeChats, wakesSaved, wakeTasks, wakeText, wakeTools,
} from './wakes.js';

const agent = { id: 'a', name: 'Ada', systemPrompt: '', provider: 'p', model: 'm', maxTurns: 5, allowedTools: [], mcpServers: [], plugins: [] };
writeFileSync(join(home, 'caretaker.json'), JSON.stringify({ port: 1, providers: [{ name: 'p', endpoint: 'http://x/v1' }], projects: [] }));
writeFileSync(join(home, 'agents.json'), JSON.stringify([agent]));
after(async () => {
  __resetFetch();
  await Promise.all([wakesSaved(), unreadSaved()]);
  rmSync(home, { recursive: true, force: true });
});

const session = async () => (await createSession({ agentId: 'a', title: 't', workingDir: '' })).id;
const task = (sessionId: string, more: Partial<Task>): Task =>
  ({ id: 'w-1', projectId: 'w', seq: 1, title: 'Export', status: 'active', noProgressCount: 0, maxNoProgress: 5, lockedAt: null, origin: { agentId: 'a', sessionId }, ...more }) as Task;
/** What a pass would say, without running it. */
async function pass(opts: { busy?: boolean; at?: number } = {}): Promise<WakeEvent[][]> {
  const said: WakeEvent[][] = [];
  await wakeChats({ running: () => !!opts.busy, prepare: async () => (events) => void said.push(events) }, opts.at);
  return said;
}
const schedule = async (id: string, minutes: unknown, note = 'look at the build') =>
  (await wakeTools(id, 'a')[0]!.execute({ minutes, note }, {} as never)).content;
const IN_AN_HOUR = Date.now() + 3_600_000;

test('what a chat is told of: the end and the stops nobody chose', () => {
  assert.equal(taskEvent(task('s', { status: 'done' }))?.kind, 'task');
  assert.deepEqual(taskEvent(task('s', { status: 'blocked', blockedReason: 'no key' })), { kind: 'task', id: 'w-1', title: 'Export', status: 'blocked', reason: 'no key' });
  assert.ok(taskEvent(task('s', { status: 'paused', noProgressCount: 5 })));
  for (const no of [{ status: 'paused' }, { status: 'active' }, { status: 'reviewing' }, { status: 'done', lockedAt: 'now' }, { status: 'done', origin: null }, { status: 'done', archived: true }] as Partial<Task>[]) {
    assert.equal(taskEvent(task('s', no)), null, JSON.stringify(no));
  }
});

test('told once of each end, together, and not while it works', async () => {
  const id = await session();
  const old = task(id, { id: 'w-0', status: 'done' });
  wakeTasks([old]); // the first time ever: no news
  assert.deepEqual(await pass(), []);

  wakeTasks([old, task(id, { status: 'done' }), task(id, { id: 'w-2', status: 'blocked' })]);
  assert.deepEqual(await pass({ busy: true }), []);
  const [events] = await pass();
  assert.deepEqual(events!.map((e) => e.kind === 'task' && e.id), ['w-1', 'w-2']);
  assert.deepEqual(await pass(), []);
  await wakesSaved();
  assert.equal(JSON.parse(readFileSync(join(home, 'chat-wakes.json'), 'utf8')).told['w-1'], 'done');

  // Woken again, it is news when it ends again; not before, though it was last read as done.
  taskGoesOn('w-1');
  assert.deepEqual(await pass(), []);
  wakeTasks([task(id, { status: 'done' })]);
  assert.equal((await pass()).length, 1);

  // Its agent read it, or the user stopped it.
  taskGoesOn('w-1');
  toldTask('w-1', 'done');
  wakeTasks([task(id, { status: 'done' })]);
  assert.deepEqual(await pass(), []);
});

test('what stands in the way of a request is news once for each commit', async () => {
  const id = await session();
  toldTask('w-1', 'done');
  const now = { state: 'open', base: 'main', head: 'h1', checks: 'failed', failed: ['test'], conflicts: false };
  const request = (more: object) => ({ service: 'gitlab' as const, number: 5, url: 'https://x/5', base: 'main', commit: 'c', now: { ...now, ...more } as RequestNow });
  const at = (more: object, status: Task['status'] = 'done') => wakeTasks([task(id, { status, request: request(more) })]);
  for (const quiet of [{ checks: 'running' }, { checks: 'passed' }, { state: 'merged' }]) {
    at(quiet);
    assert.deepEqual(await pass(), [], JSON.stringify(quiet));
  }
  at({});
  const [events] = await pass();
  assert.deepEqual(events, [{ kind: 'request', id: 'w-1', title: 'Export', service: 'gitlab', url: 'https://x/5', status: 'checks', failed: ['test'] }]);
  assert.match(wakeText(events!).expanded, /The merge request of task w-1 "Export" \(https:\/\/x\/5\): checks failed: test/);
  assert.deepEqual(await pass(), []);
  at({ head: 'h2' }, 'active');
  assert.deepEqual(await pass(), []);
  toldTask('w-1', 'done');
  at({ head: 'h2', checks: 'passed', conflicts: true });
  assert.equal((await pass())[0]!.length, 1);
  // Each comment is news of its own, whatever the checks say.
  at({ checks: 'passed', comments: ['c1'] });
  assert.deepEqual((await pass())[0]!.map((e) => e.kind === 'request' && e.status), ['comments']);
  assert.deepEqual(await pass(), []);
  at({ checks: 'passed', comments: ['c1', 'c2'] });
  assert.match(wakeText((await pass())[0]!).expanded, /new comments.*Those who comment are not the user/s);
  at({ state: 'closed' });
  assert.match(wakeText((await pass())[0]!).expanded, /change nothing until they say/);
  taskGoesOn('w-1');
});

test('a merge is news after the end, and only once', async () => {
  const id = await session();
  const merged = { into: 'main', commit: 'c' };
  toldTask('w-1', 'done');
  wakeTasks([task(id, { status: 'done', merged })]);
  const [events] = await pass();
  assert.equal(events![0]!.kind === 'task' && events![0]!.status, 'merged');
  assert.deepEqual(await pass(), []);
  const { expanded } = wakeText(events!);
  assert.match(expanded, /the user merged its work/);
  assert.doesNotMatch(expanded, /task_read/);
  // On the site: the folder new tasks start from does not have it.
  assert.match(wakeText([{ kind: 'task', id: 'w-1', title: 'Export', status: 'merged', pull: true }]).expanded, /ask the user to pull there/);
});

test('a wake-up waits for its time, can be cancelled, and goes with its conversation', async () => {
  const id = await session();
  assert.match(await schedule(id, 0), /^Error/);
  assert.match(await schedule(id, 'soon'), /^Error/);
  assert.match(await schedule(id, 20), /^Wake-up \w+ set for/);
  await schedule(id, 30, 'second');
  const [first] = pendingWakes(id).wakes;
  assert.equal(first!.note, 'look at the build');
  assert.deepEqual(await pass(), []);
  assert.equal(cancelWake(id, first!.id), true);
  assert.equal(cancelWake(id, first!.id), false);
  assert.deepEqual(await pass({ at: IN_AN_HOUR }), [[{ kind: 'timer', note: 'second' }]]);
  assert.deepEqual(pendingWakes(id).wakes, []);

  for (let i = 0; i < 5; i++) await schedule(id, 5);
  assert.match(await schedule(id, 5), /pending already/);
  forgetWakes(id);
  assert.deepEqual(await pass({ at: IN_AN_HOUR }), []);

  const gone = 'never-saved';
  await schedule(gone, 5);
  assert.deepEqual(await pass({ at: IN_AN_HOUR }), []);
  assert.deepEqual(pendingWakes(gone).wakes, []);
});

test('after ten turns of its own it waits for the user, and loses nothing', async () => {
  const id = await session();
  for (let i = 0; i < MAX_AUTO_TURNS; i++) {
    await schedule(id, 5);
    assert.equal((await pass({ at: IN_AN_HOUR })).length, 1);
  }
  assert.match(await schedule(id, 5, 'the last'), /wait for their next message/);
  assert.deepEqual(await pass({ at: IN_AN_HOUR }), []);
  assert.equal(pendingWakes(id).held, true);
  assert.equal(chatMarks()[id], 'unread');
  userWrote(id);
  assert.equal(pendingWakes(id).held, false);
  assert.deepEqual(await pass({ at: IN_AN_HOUR }), [[{ kind: 'timer', note: 'the last' }]]);
});

test('a conversation nobody has open runs a turn: an event, not words of the user', async () => {
  const id = await session();
  const asked: any[] = [];
  __setFetch((async (_url: unknown, init: RequestInit) => {
    asked.push(JSON.parse(String(init.body)));
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: 'It is over.' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  }) as never);
  const got: HostToView[] = [];
  const watch = (msg: HostToView) => void got.push(msg);
  const chat = liveChat(id);
  chat.join(watch);
  await chat.open(watch, async () => []);
  await schedule(id, 5);
  await wakeChats({ running: chatRunning, prepare: prepareWake }, IN_AN_HOUR);
  for (let i = 0; i < 200 && chatRunning(id); i++) await new Promise((r) => setTimeout(r, 10));
  const [event, answer] = (await readSession('a', id)).messages;
  assert.deepEqual([event!.role, event!.ownText, event!.wake], ['user', '', [{ kind: 'timer', note: 'look at the build' }]]);
  assert.equal(answer!.content, 'It is over.');
  const sent = asked[0].messages.at(-1).content;
  assert.match(sent, /look at the build/);
  assert.match(sent, /Caretaker wrote this message, not the user/);
  assert.deepEqual(got.filter((m) => ['wake', 'chunk', 'done'].includes(m.type)).map((m) => m.type), ['wake', 'chunk', 'done']);
  assert.equal(chatMarks()[id], 'unread'); // open in a window, but nobody is looking
  chat.leave(watch);
});
