// The terminals of the conversations. Each one is a shell of the user's, kept
// here and not by a window: closing the page or opening another conversation
// stops nothing. It ends when the user closes it, when its conversation goes
// away or when caretaker stops. What it shows is in memory only.

import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { basename, isAbsolute, relative, resolve } from 'node:path';
import type { IPty } from '@lydell/node-pty';
import { commandEnv, probeShellEnv } from '../harness/tools/builtin/shell-env.js';
import { CodedError, type Coded } from '../lib/coded.js';
import { killInContainer, terminalExecArgs } from '../lib/docker.js';
import { runningInContainer, runningOnHost, type Running } from './program.js';
import { createScreen, type Screen } from './screen.js';

export interface TerminalSummary {
  id: string;
  /** Which one of its conversation: what tells it from the others. */
  n: number;
  dir: string;
  docker?: true;
  /** `ended`: kept because what it shows says why, or because it never began. */
  state: 'starting' | 'running' | 'ended';
  error?: { message: string } & Partial<Coded>;
  exitCode?: number;
}

/** What a window is sent. `screen` replaces all it had. */
export type TerminalEvent =
  | { kind: 'screen'; data: string; cols: number; rows: number }
  | { kind: 'data'; data: string }
  | { kind: 'size'; cols: number; rows: number };

/** A window that shows one. */
interface Viewer {
  send: (event: TerminalEvent) => void;
  /** Characters sent and not drawn yet. */
  owed: number;
  /** Too far behind: it gets nothing until it has caught up, then the screen. */
  behind: boolean;
}

/** The container of the conversation, when its commands run in one. */
export interface TerminalContainer {
  name: string;
  prepare: () => Promise<void>;
  release: () => void;
}

interface Entry {
  summary: TerminalSummary;
  sessionId: string;
  screen: Screen;
  cols: number;
  rows: number;
  viewers: Map<object, Viewer>;
  pty?: IPty;
  shell: string;
  container?: TerminalContainer | null;
  tag: string;
  startedAt: number;
  /** Characters the screen has not taken yet: over a limit the program waits. */
  pending: number;
  closing: boolean;
  /** When the shell has ended. */
  gone: Promise<void>;
  end: () => void;
  /** A window has said its size. */
  sized: () => void;
}

const MAX_OWED = 500_000;
const CAUGHT_UP = 100_000;
const MAX_PENDING = 1_000_000;
/** One that ends badly so soon says why on its screen. */
const TOO_SOON_MS = 3000;
const HANGUP_MS = 2000;
const WAIT_SIZE_MS = 500;

const terminals = new Map<string, Entry>();
const listeners = new Set<(sessionId: string) => void>();

const changed = (sessionId: string) => {
  for (const listener of listeners) listener(sessionId);
};

/** Called when the list of a conversation's terminals changes. */
export function onTerminalsChange(listener: (sessionId: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const of = (sessionId: string): Entry[] => [...terminals.values()].filter((t) => t.sessionId === sessionId);

export const sessionTerminals = (sessionId: string): TerminalSummary[] => of(sessionId).map((t) => t.summary);

type Module = typeof import('@lydell/node-pty');
let loaded: Promise<Module> | undefined;
const load = (): Promise<Module> => (loaded ??= import('@lydell/node-pty'));

/** Why this computer cannot have any: the module that opens them is built for
 *  each system, and is not there for some. Null when it can. */
export const terminalsUnavailable = (): Promise<CodedError | null> =>
  load().then(
    () => null,
    (err) => new CodedError('error.terminalModule', undefined, ` ${err instanceof Error ? err.message.split('\n')[0] : err}`),
  );

function shellOf(): { file: string; args: string[] } {
  if (process.platform === 'win32') return { file: 'powershell.exe', args: [] };
  let file = process.env.SHELL ?? '';
  try {
    file ||= userInfo().shell ?? '';
  } catch {
    // No entry for this user.
  }
  if (!file || /\/(nologin|false)$/.test(file)) file = '/bin/sh';
  // On a Mac the profile is read by login shells, and terminals open one.
  return { file, args: process.platform === 'darwin' ? ['-l'] : [] };
}

/** What a window asks for, made a size a terminal can have. */
const sane = ({ cols, rows }: { cols: number; rows: number }) => {
  const fit = (n: number, least: number, other: number) => (Number.isFinite(n) ? Math.min(Math.max(Math.floor(n), least), 1000) : other);
  return { cols: fit(cols, 2, 80), rows: fit(rows, 1, 24) };
};

/** Open one in `dir`. It is in the list at once; a container may take its time.
 *  Without a size, it waits a moment for the window that shows it to say one: a
 *  shell writes its prompt again when the size changes. */
export function openTerminal(sessionId: string, dir: string, asked?: { cols: number; rows: number } | undefined, container?: TerminalContainer | null): TerminalSummary {
  const size = sane(asked ?? { cols: 80, rows: 24 });
  const id = randomUUID();
  const taken = new Set(of(sessionId).map((t) => t.summary.n));
  let n = 1;
  while (taken.has(n)) n++;
  let end = () => {};
  const gone = new Promise<void>((done) => (end = done));
  const entry: Entry = {
    summary: { id, n, dir, state: 'starting', ...(container ? { docker: true as const } : {}) },
    sessionId,
    screen: createScreen(size.cols, size.rows, (data) => entry.pty?.write(data)),
    ...size,
    viewers: new Map(),
    shell: '',
    container,
    tag: randomUUID(),
    startedAt: 0,
    pending: 0,
    closing: false,
    gone,
    end,
    sized: () => {},
  };
  const sized = asked ? undefined : new Promise<void>((done) => {
    entry.sized = done;
    setTimeout(done, WAIT_SIZE_MS).unref();
  });
  terminals.set(id, entry);
  changed(sessionId);
  void start(entry, sized).catch((err) => {
    entry.summary = { ...entry.summary, state: 'ended', error: { message: err instanceof Error ? err.message : String(err), ...(err instanceof CodedError ? err.by : {}) } };
    finish(entry, true);
  });
  return entry.summary;
}

async function start(entry: Entry, sized?: Promise<void>): Promise<void> {
  const { summary, container } = entry;
  const unavailable = await terminalsUnavailable();
  if (unavailable) throw unavailable;
  const pty = await load();
  if (!(await stat(summary.dir).then((s) => s.isDirectory(), () => false))) throw new CodedError('error.chatFolderGone', undefined, ` ${summary.dir}`);
  await probeShellEnv();
  await container?.prepare();
  await sized;
  if (entry.closing) return finish(entry, false);

  const { file, args } = container ? { file: 'docker', args: terminalExecArgs(container.name, summary.dir, entry.tag) } : shellOf();
  entry.shell = basename(file);
  const child = pty.spawn(file, args, {
    name: 'xterm-256color',
    cols: entry.cols,
    rows: entry.rows,
    cwd: container ? undefined : summary.dir,
    env: { ...commandEnv(), TERM: 'xterm-256color', COLORTERM: 'truecolor' },
  });
  entry.pty = child;
  entry.startedAt = Date.now();
  entry.summary = { ...summary, state: 'running' };
  child.onData((data) => {
    entry.pending += data.length;
    if (entry.pending > MAX_PENDING) child.pause();
    // The windows get it once the screen has it, so that one which comes
    // between two pieces has neither a hole nor the same one twice.
    entry.screen.write(data, () => {
      entry.pending -= data.length;
      if (entry.pending <= MAX_PENDING / 2) child.resume();
      for (const viewer of entry.viewers.values()) give(viewer, data);
    });
  });
  child.onExit(({ exitCode }) => {
    entry.pty = undefined;
    // A container taken away, or made again, ends it from outside.
    const badly = exitCode !== 0 && (Date.now() - entry.startedAt < TOO_SOON_MS || (!!container && exitCode === 137));
    entry.summary = { ...entry.summary, state: 'ended', exitCode };
    // After its last words.
    entry.screen.write('', () => finish(entry, badly));
  });
  changed(entry.sessionId);
}

/** The shell is over. `keep`: its tab stays, to be read and closed. */
function finish(entry: Entry, keep: boolean): void {
  entry.container?.release();
  entry.container = null;
  if (!keep || entry.closing) {
    terminals.delete(entry.summary.id);
    entry.screen.dispose();
  }
  entry.end();
  changed(entry.sessionId);
}

function give(viewer: Viewer, data: string): void {
  if (viewer.behind) return;
  viewer.owed += data.length;
  viewer.send({ kind: 'data', data });
  if (viewer.owed > MAX_OWED) viewer.behind = true;
}

function giveScreen(entry: Entry, viewer: Viewer): void {
  const data = entry.screen.snapshot();
  viewer.behind = false;
  viewer.owed += data.length;
  viewer.send({ kind: 'screen', data, cols: entry.cols, rows: entry.rows });
}

/** Show one in a window, `key`: its screen first, then what comes. */
export function watchTerminal(id: string, key: object, send: Viewer['send']): void {
  const entry = terminals.get(id);
  entry?.screen.write('', () => {
    if (terminals.get(id) !== entry) return;
    const viewer: Viewer = { send, owed: 0, behind: false };
    entry.viewers.set(key, viewer);
    giveScreen(entry, viewer);
  });
}

export function unwatchTerminal(id: string, key: object): void {
  const entry = terminals.get(id);
  // After the watching under way, if any.
  entry?.screen.write('', () => entry.viewers.delete(key));
}

/** The window has drawn so many characters more. */
export function drawn(id: string, key: object, chars: number): void {
  const entry = terminals.get(id);
  const viewer = entry?.viewers.get(key);
  if (!entry || !viewer) return;
  viewer.owed = Math.max(0, viewer.owed - chars);
  if (viewer.behind && viewer.owed < CAUGHT_UP) {
    entry.screen.write('', () => {
      if (entry.viewers.get(key) === viewer && viewer.behind) giveScreen(entry, viewer);
    });
  }
}

export function typeInTerminal(id: string, data: string): void {
  terminals.get(id)?.pty?.write(String(data));
}

/** There is one size for all the windows: the last that asks has it. */
export function resizeTerminal(id: string, ...asked: [cols: number, rows: number]): void {
  const { cols, rows } = sane({ cols: asked[0], rows: asked[1] });
  const entry = terminals.get(id);
  if (!entry || (entry.cols === cols && entry.rows === rows)) return;
  // In its place among the output, or the lines would wrap elsewhere.
  entry.screen.write('', () => {
    if (terminals.get(id) !== entry) return;
    Object.assign(entry, { cols, rows });
    entry.screen.resize(cols, rows);
    entry.sized();
    for (const { send } of entry.viewers.values()) send({ kind: 'size', cols, rows });
    try {
      entry.pty?.resize(cols, rows);
    } catch {
      // It has just ended.
    }
  });
}

/** What runs in it; see `Running`. */
export async function runningIn(id: string): Promise<Running> {
  const entry = terminals.get(id);
  if (!entry?.pty) return null;
  if (entry.container) return runningInContainer(entry.container.name, entry.tag);
  return runningOnHost(entry.pty.pid, entry.shell, entry.pty.process);
}

/** End it with what runs in it, and take it off the list. */
export async function closeTerminal(id: string): Promise<void> {
  const entry = terminals.get(id);
  if (!entry || entry.closing) return entry?.gone;
  entry.closing = true;
  const { pty, container } = entry;
  if (!pty) {
    // Not begun, and then `start` sees to it; or ended, and only shown.
    if (entry.summary.state === 'ended') finish(entry, false);
    return entry.summary.state === 'ended' ? undefined : entry.gone;
  }
  // Ending `docker exec` leaves the shell and its programs in the container.
  if (container) void killInContainer(container.name, entry.tag);
  const kill = (signal?: string) => {
    try {
      pty.kill(signal);
    } catch {
      // Gone meanwhile.
    }
  };
  if (!container) kill();
  const late = setTimeout(() => kill(process.platform === 'win32' ? undefined : 'SIGKILL'), container ? 2 * HANGUP_MS : HANGUP_MS);
  await entry.gone;
  clearTimeout(late);
}

/** Those of a conversation; with `under`, only the ones that work in that folder. */
export async function closeSessionTerminals(sessionId: string, under?: string): Promise<void> {
  const inside = (dir: string) => {
    const rel = relative(resolve(under!), resolve(dir));
    return !rel.startsWith('..') && !isAbsolute(rel);
  };
  await Promise.all(of(sessionId).filter((t) => !under || t.container || inside(t.summary.dir)).map((t) => closeTerminal(t.summary.id)));
}

/** Caretaker stops: what runs on this computer goes with it. */
export function closeAllTerminals(): void {
  for (const { summary } of [...terminals.values()]) void closeTerminal(summary.id);
}

export interface TerminalText {
  lines: string[];
  fullScreen: boolean;
  /** Older lines may be gone. */
  full: boolean;
}

/** Its content with all that has arrived until now. */
export function readTerminal(id: string): Promise<TerminalText | null> {
  const entry = terminals.get(id);
  if (!entry) return Promise.resolve(null);
  return new Promise((done) =>
    entry.screen.write('', () => done({ lines: entry.screen.lines(), fullScreen: entry.screen.fullScreen(), full: entry.screen.full() })),
  );
}
