import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setShellEnvForTest } from '../harness/tools/builtin/shell-env.js';
import { createScreen } from './screen.js';
import {
  closeSessionTerminals,
  closeTerminal,
  drawn,
  onTerminalsChange,
  openTerminal,
  readTerminal,
  resizeTerminal,
  runningIn,
  sessionTerminals,
  terminalsUnavailable,
  typeInTerminal,
  unwatchTerminal,
  watchTerminal,
  type TerminalEvent,
} from './terminals.js';
import { pickLines, terminalTools } from './tools.js';

const size = { cols: 80, rows: 24 };
const skip = process.platform === 'win32' ? 'a POSIX shell' : false;
let dir: string;
const shell = process.env.SHELL;

before(async () => {
  process.env.SHELL = '/bin/sh';
  setShellEnvForTest({});
  dir = await realpath(await mkdtemp(join(tmpdir(), 'caretaker-terminal-')));
});
after(async () => {
  if (shell === undefined) delete process.env.SHELL;
  else process.env.SHELL = shell;
  await rm(dir, { recursive: true, force: true });
});

async function until<T>(what: string, check: () => Promise<T> | T): Promise<NonNullable<T>> {
  for (let i = 0; i < 200; i++) {
    const got = await check();
    if (got) return got as NonNullable<T>;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`never happened: ${what}`);
}
const shows = (id: string, text: string) => until(text, async () => (await readTerminal(id))?.lines.some((l) => l === text));
async function open(session: string): Promise<string> {
  const { id } = openTerminal(session, dir, size);
  await until('running', () => sessionTerminals(session).find((t) => t.id === id)?.state === 'running');
  return id;
}

test('the screen is read as text: no colours, the last state of a progress bar, wrapped lines joined', async () => {
  const screen = createScreen(10, 4, () => {});
  const done = new Promise<void>((r) => screen.write('\x1b[31mred\x1b[0m\r\n10%\r50%\r100%\r\n0123456789abcdef\r\n\r\n', r));
  await done;
  assert.deepEqual(screen.lines(), ['red', '100%', '0123456789abcdef']);
  assert.equal(screen.fullScreen(), false);
  await new Promise<void>((r) => screen.write('\x1b[?1049h\x1b[Hvim', r));
  assert.deepEqual(screen.lines(), ['vim']);
  assert.equal(screen.fullScreen(), true);
});

test('the screen answers a program that asks where the cursor is', async () => {
  const said: string[] = [];
  const screen = createScreen(80, 24, (d) => said.push(d));
  await new Promise<void>((r) => screen.write('ab\x1b[6n\x1b[c', r));
  assert.equal(said[0], '\x1b[1;3R');
  assert.equal(said.length, 2);
});

test('a window that comes later gets the whole state, a hidden cursor included', async () => {
  const screen = createScreen(80, 24, () => {});
  await new Promise<void>((r) => screen.write('one\r\n\x1b[31mtwo\x1b[?25l\x1b[?2004h', r));
  const again = createScreen(80, 24, () => {});
  await new Promise<void>((r) => again.write(screen.snapshot(), r));
  assert.deepEqual(again.lines(), ['one', 'two']);
  assert.equal(again.snapshot(), screen.snapshot());
  assert.ok(screen.snapshot().endsWith('\x1b[?25l') && screen.snapshot().includes('\x1b[?2004h'));
});

test('the lines asked for', () => {
  const text = { lines: Array.from({ length: 300 }, (_, i) => (i % 100 === 49 ? `error ${i + 1}` : `line ${i + 1}`)), full: false, fullScreen: false };
  const last = pickLines(text, {}).split('\n');
  assert.equal(last[0], 'Lines 201-300 of 300.');
  assert.equal(last.at(-1), '300: line 300');
  assert.match(pickLines(text, { lines: 2 }), /^Lines 299-300 of 300\.\n299: line 299\n300: line 300$/);
  assert.match(pickLines(text, { from: 10, lines: 2 }), /^Lines 10-11 of 300\.\n10: line 10\n11: line 11$/);
  assert.match(pickLines(text, { from: 900 }), /^There are only 300 lines\.$/);
  assert.equal(pickLines(text, { search: 'ERROR' }), '3 of 300 lines have that text.\n50: error 50\n150: error 150\n250: error 250');
  assert.match(pickLines(text, { search: 'error 50', context: 1 }), /\n49: line 49\n50: error 50\n51: line 51$/);
  assert.match(pickLines(text, { search: 'nothing' }), /^None of the 300 lines/);
  const wide = { ...text, lines: Array.from({ length: 300 }, () => 'x'.repeat(1000)) };
  const capped = pickLines(wide, { lines: 500 });
  assert.ok(capped.length < 17_000);
  assert.match(capped, /^Lines 286-300 of 300/);
  assert.match(pickLines(wide, { from: 1, lines: 500 }), /^Lines 1-15 of 300/);
});

test('a shell in the folder, which goes on without a window and is read by the agent', { skip }, async () => {
  assert.equal(await terminalsUnavailable(), null);
  const id = await open('a');
  typeInTerminal(id, 'pwd; echo one-$((40+2))\r');
  await shows(id, 'one-42');
  assert.ok((await readTerminal(id))!.lines.includes(dir));
  assert.equal(await runningIn(id), null);

  typeInTerminal(id, 'sleep 30\r');
  if (process.platform === 'linux') {
    await until('sleep', async () => (await runningIn(id)) === 'sleep');
    const [list, read] = terminalTools('a');
    assert.match((await list!.execute({}, {} as never)).content, /^Terminal 1: .*running sleep, \d+ lines$/);
    assert.match((await read!.execute({ search: 'one-42' }, {} as never)).content, /: one-42$/);
  }
  // Another conversation sees nothing of it.
  assert.match((await terminalTools('b')[1]!.execute({ terminal: 1 }, {} as never)).content, /^Error: no terminal is open/);

  await closeTerminal(id);
  assert.deepEqual(sessionTerminals('a'), []);
});

test('a window gets the screen and then what comes, and follows the size', { skip }, async () => {
  const id = await open('w');
  typeInTerminal(id, 'echo before-$((1+1))\r');
  await shows(id, 'before-2');
  const got: TerminalEvent[] = [];
  const key = {};
  watchTerminal(id, key, (e) => got.push(e));
  await until('the screen', () => got.length);
  assert.equal(got[0]!.kind, 'screen');
  assert.match((got[0] as { data: string }).data, /before-2/);
  typeInTerminal(id, 'echo after-$((1+1))\r');
  await until('the rest', () => got.slice(1).map((e) => (e.kind === 'data' ? e.data : '')).join('').includes('after-2'));
  resizeTerminal(id, 100, 30);
  await until('the size', () => got.some((e) => e.kind === 'size' && e.cols === 100 && e.rows === 30));
  typeInTerminal(id, 'stty size\r');
  await shows(id, '30 100');
  unwatchTerminal(id, key);
  const before = got.length;
  typeInTerminal(id, 'echo unseen-$((1+1))\r');
  await shows(id, 'unseen-2');
  assert.equal(got.length, before);
  await closeTerminal(id);
});

test('without a size, the shell begins with the one of the window that shows it', { skip }, async () => {
  const { id } = openTerminal('z', dir);
  const sizes: string[] = [];
  watchTerminal(id, {}, (e) => e.kind !== 'data' && sizes.push(`${e.cols}x${e.rows}`));
  await until('the screen', () => sizes.length);
  resizeTerminal(id, 55, 11);
  await until('running', () => sessionTerminals('z')[0]?.state === 'running');
  assert.deepEqual(sizes, ['80x24', '55x11']);
  typeInTerminal(id, 'stty size\r');
  await shows(id, '11 55');
  await closeTerminal(id);
});

test('a window that cannot keep up is given the screen when it has caught up', { skip }, async () => {
  const id = await open('slow');
  const got: TerminalEvent[] = [];
  const key = {};
  watchTerminal(id, key, (e) => got.push(e));
  await until('the screen', () => got.length);
  typeInTerminal(id, 'seq 1 300000; echo end-$((1+1))\r');
  await shows(id, 'end-2');
  const sent = got.reduce((n, e) => n + (e.kind === 'size' ? 0 : e.data.length), 0);
  assert.ok(sent < 700_000, `${sent}`);
  drawn(id, key, sent);
  const last = await until('the screen again', () => (got.at(-1)!.kind === 'screen' ? got.at(-1) : undefined));
  assert.match((last as { data: string }).data, /end-2/);
  await closeTerminal(id);
});

test('one that ends by itself leaves the list, one that fails at once stays to be read', { skip }, async () => {
  let changes = 0;
  const stop = onTerminalsChange((s) => s === 'e' && changes++);
  const id = await open('e');
  typeInTerminal(id, 'exit\r');
  await until('gone', () => sessionTerminals('e').length === 0);
  assert.ok(changes >= 3);
  stop();

  process.env.SHELL = '/bin/false-shell-that-is-not-there';
  const bad = openTerminal('e', dir, size);
  const ended = await until('ended', () => sessionTerminals('e').find((t) => t.state === 'ended')).finally(() => (process.env.SHELL = '/bin/sh'));
  assert.equal(ended.id, bad.id);
  await closeTerminal(bad.id);
  assert.deepEqual(sessionTerminals('e'), []);
});

test('a folder that is not there, and a container that cannot be had', async () => {
  openTerminal('f', join(dir, 'gone'), size);
  const ended = await until('ended', () => sessionTerminals('f').find((t) => t.state === 'ended'));
  assert.equal(ended.error?.code, 'error.chatFolderGone');
  let released = 0;
  openTerminal('f', dir, size, { name: 'x', prepare: () => Promise.reject(new Error('no docker')), release: () => released++ });
  const second = await until('ended', () => sessionTerminals('f').find((t) => t.n === 2 && t.state === 'ended'));
  assert.equal(second.error?.message, 'no docker');
  assert.equal(released, 1);
  await closeSessionTerminals('f');
  assert.deepEqual(sessionTerminals('f'), []);
});

test('a worktree takes away the terminals that are in it, and only those', { skip }, async () => {
  const a = await open('t');
  const other = openTerminal('t', tmpdir(), size);
  await until('running', () => sessionTerminals('t').every((t) => t.state === 'running'));
  await closeSessionTerminals('t', dir);
  assert.deepEqual(sessionTerminals('t').map((t) => t.id), [other.id]);
  assert.notEqual(a, other.id);
  await closeSessionTerminals('t');
});
