import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.CARETAKER_HOME = mkdtempSync(join(tmpdir(), 'ct-standby-'));

import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { agent as acpAgent, PROTOCOL_VERSION } from '@agentclientprotocol/sdk/unstable';
import type { AgentConfig, ProviderConfig } from '../../types.js';
import { __resetConnector, __setConnector } from '../acp_pool.js';
import { __closeStandby, noteVerdict, readiness, warmUp } from './standby.js';
import { asJudge, supervise } from './supervisor.js';

const provider: ProviderConfig = { name: 'c', type: 'acp', endpoint: '', command: 'fake' };
const judge: AgentConfig = { id: 'j', name: 'J', systemPrompt: '', provider: 'c', model: '', allowedTools: [], maxTurns: 5 };
const who = asJudge(judge, provider);

type Child = { cwd: string; prompts: number; alive: boolean; end: () => void };
let children: Child[] = [];
/** Each child waits for this before it answers `session/new`. */
let gate: Promise<void> = Promise.resolve();
let broken = false;

beforeEach(() => {
  children = [];
  gate = Promise.resolve();
  broken = false;
  __setConnector((_p, client) => {
    const child: Child = { cwd: '', prompts: 0, alive: true, end: () => {} };
    children.push(child);
    const conn = client.connect(
      acpAgent({ name: 'fake' })
        .onRequest('initialize', () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: {}, agentInfo: { name: 'claude-agent-acp', version: '1' } }))
        .onRequest('session/new', async (ctx: any) => {
          await gate;
          if (broken) throw new Error('no login');
          child.cwd = ctx.params.cwd;
          return { sessionId: 's' };
        })
        .onRequest('session/prompt', async (ctx: any) => {
          child.prompts++;
          const content = { type: 'text', text: '{"decision":"allow","reason":"ok"}' };
          await ctx.client.notify('session/update', { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content } });
          return { stopReason: 'end_turn' };
        }),
    );
    child.end = () => {
      child.alive = false;
      conn.close();
    };
    return { conn, kill: child.end };
  });
});
afterEach(() => {
  __closeStandby();
  __resetConnector();
});

const state = () => readiness(who, provider).state;
async function until(wanted: string) {
  for (let i = 0; i < 200 && state() !== wanted; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(state(), wanted);
}
/** The program of the warm-up is there, so it is the first of `children`. */
async function started() {
  for (let i = 0; i < 200 && children.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
}
const ask = (signal?: AbortSignal) =>
  supervise({ agent: judge, provider, transcript: [], call: { name: 'bash', args: { command: 'ls' } }, workingDir: '/p', signal });

test('a warm program answers one question, and another is started in its place', async () => {
  assert.equal(state(), 'asleep');
  warmUp(who, provider);
  warmUp(who, provider);
  assert.equal(state(), 'warming');
  await until('ready');
  assert.equal(children.length, 1);
  assert.equal((await ask()).decision, 'allow');
  await until('ready');
  assert.deepEqual(children.map((c) => [c.prompts, c.alive]), [[1, false], [0, true]]);
  assert.equal(existsSync(children[0].cwd), false);
  await ask();
  assert.deepEqual(children.slice(0, 2).map((c) => c.prompts), [1, 1]);
});

test('a question asked during the warm-up waits for it', async () => {
  let open = () => {};
  gate = new Promise((r) => (open = r));
  warmUp(who, provider);
  await started();
  const verdict = ask();
  await new Promise((r) => setTimeout(r, 50));
  open();
  assert.equal((await verdict).decision, 'allow');
  assert.equal(children[0].prompts, 1);
});

test('a stop during the warm-up ends the wait and leaves no program behind', async () => {
  let open = () => {};
  gate = new Promise((r) => (open = r));
  warmUp(who, provider);
  await started();
  const stop = new AbortController();
  const verdict = ask(stop.signal);
  setTimeout(() => stop.abort(), 50);
  assert.equal((await verdict).decision, 'ask');
  open();
  await until('ready');
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(children.map((c) => c.alive), [false, true]);
});

test('without a warm-up a question starts its own program and leaves none', async () => {
  assert.equal((await ask()).decision, 'allow');
  assert.deepEqual(children.map((c) => c.alive), [false]);
  assert.equal(state(), 'asleep');
});

test('a program that does not start says why, and the next warm-up tries again', async () => {
  broken = true;
  warmUp(who, provider);
  await until('failed');
  assert.equal(children[0].alive, false);
  broken = false;
  warmUp(who, provider);
  await until('ready');
});

test('a program that ends by itself is replaced at the next question', async () => {
  warmUp(who, provider);
  await until('ready');
  children[0].end();
  await until('asleep');
  assert.equal((await ask()).decision, 'allow');
});

test('any other provider is ready at once, until a verdict does not come', () => {
  const api: ProviderConfig = { name: 'p', endpoint: 'http://x' };
  const w = asJudge(judge, api);
  warmUp(w, api);
  assert.deepEqual(readiness(w, api), { state: 'ready' });
  noteVerdict(w, api, 'timeout');
  assert.equal(readiness(w, api).state, 'failed');
  noteVerdict(w, api);
  assert.deepEqual(readiness(w, api), { state: 'ready' });
  assert.equal(children.length, 0);
});
