import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { loadConfig, saveAgents, saveConfig } from '../../store/json.js';
import { canOpenBrowser, runSetup } from './setup.js';

const savedHome = process.env.CARETAKER_HOME;
beforeEach(() => {
  process.env.CARETAKER_HOME = mkdtempSync(path.join(os.tmpdir(), 'ct-acp-setup-'));
});
after(() => {
  if (savedHome === undefined) delete process.env.CARETAKER_HOME;
  else process.env.CARETAKER_HOME = savedHome;
});

/** Starts a setup and resolves to its page and to how it ends. */
async function start(signal?: AbortSignal) {
  const lines: string[] = [];
  let opened!: (url: URL) => void;
  const page = new Promise<URL>((r) => (opened = r));
  const result = runSetup({
    signal,
    pollMs: 20,
    log: (l) => lines.push(l),
    open: (url) => opened(new URL(url)),
  });
  return { url: await page, lines, result };
}

const addAgent = async () => {
  await saveConfig({ ...(await loadConfig()), providers: [{ name: 'p', endpoint: 'http://x' }] });
  await saveAgents([
    { id: 'a', name: 'Ada', systemPrompt: '', provider: 'p', model: 'm', allowedTools: [], maxTurns: 1 },
  ]);
};

test('the page is served until Done, says when an agent is ready, and leaves nothing listening', async () => {
  const { url, lines, result } = await start();
  assert.equal(url.search, '?setup');
  assert.ok(lines.some((l) => l.includes(url.href)), 'the address is in the terminal too');
  const ws = new WebSocket(`ws://${url.host}/api/ws`);
  const closed = new Promise((r) => ws.on('close', r));
  await new Promise((r) => ws.on('open', r));

  await addAgent();
  while (!lines.some((l) => l.includes('Agent "Ada" is ready'))) await new Promise((r) => setTimeout(r, 10));
  await fetch(new URL('/api/setup/done', url), { method: 'POST' });
  assert.equal(await result, true);
  await closed;
  await assert.rejects(fetch(url));
});

test('stopped before there is an agent, it says so', async () => {
  const stop = new AbortController();
  const { result } = await start(stop.signal);
  stop.abort();
  assert.equal(await result, false);
});

const terminal = () => Object.assign(new PassThrough(), { isTTY: true }) as unknown as NodeJS.ReadStream;

test('with no browser it goes straight to the TUI', async () => {
  const opened: string[] = [];
  const done = await runSetup({
    input: terminal(),
    hasBrowser: false,
    tui: addAgent,
    log: () => {},
    open: (url) => opened.push(url),
  });
  assert.equal(done, true);
  assert.deepEqual(opened, []);
});

test('t leaves the page for the TUI, once the page is no longer served', async () => {
  const input = terminal();
  let url = '';
  const done = await runSetup({
    input,
    hasBrowser: true,
    log: () => {},
    open: (u) => {
      url = u;
      (input as unknown as PassThrough).write('t\n');
    },
    tui: () => assert.rejects(fetch(url)),
  });
  assert.equal(done, false, 'left without an agent');
});

test('a browser is expected on a desktop, not over ssh or without a display', () => {
  assert.equal(canOpenBrowser({}, 'darwin'), true);
  assert.equal(canOpenBrowser({}, 'win32'), true);
  assert.equal(canOpenBrowser({}, 'linux'), false);
  assert.equal(canOpenBrowser({ DISPLAY: ':0' }, 'linux'), true);
  assert.equal(canOpenBrowser({ WAYLAND_DISPLAY: 'wayland-0' }, 'linux'), true);
  assert.equal(canOpenBrowser({ SSH_CONNECTION: 'x', DISPLAY: ':10' }, 'linux'), false);
  assert.equal(canOpenBrowser({ SSH_CONNECTION: 'x' }, 'darwin'), false);
  assert.equal(canOpenBrowser({ SSH_CONNECTION: 'x', BROWSER: 'code-browser.sh' }, 'linux'), true);
});
