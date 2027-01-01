// Canvases: named content (Markdown or HTML) an agent shows beside the chat.
// One JSON file each, under `canvases/`. A canvas belongs to the conversation
// that made it and goes away with it, unless the user saved it; a copy belongs
// to none, so a copy is always saved.

import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWriteFile } from '../cli/web/scheduler/telegram_window.js';
import { dataDir } from '../store/json.js';
import { wordsOf, type Step } from './steps.js';

export type CanvasFormat = 'markdown' | 'html';
/** The special ones, made of steps (steps.ts). */
export type CanvasKind = 'plan' | 'checklist';

export interface Canvas {
  id: string;
  name: string;
  format: CanvasFormat;
  content: string;
  /** Absent for a plain canvas. `content` is then the text above the steps. */
  kind?: CanvasKind;
  steps?: Step[];
  /** Of a plan. Absent once the work goes on without the button. */
  approval?: 'waiting' | 'given' | 'discarded';
  /** Conversation it belongs to; null for a copy, or once that is deleted. */
  sessionId: string | null;
  /** Listed in the Canvas section, and kept when the conversation is deleted. */
  saved: boolean;
  /** Whether its tab is open in the conversation. */
  open: boolean;
  /** Grows with every change of the content: the view reloads the page on it. */
  revision: number;
  createdAt: string;
  updatedAt: string;
}

/** Without the content, which the view loads as a page; the text of a plan is
 *  there, because the view draws plans and checklists itself. */
export type CanvasSummary = Omit<Canvas, 'content'> & { content?: string };

export interface CanvasChange {
  /** Conversations whose list changed. */
  sessionId: string | null;
  /** Canvas the agent wants on screen. */
  show?: string;
}

export const MAX_CANVAS_CHARS = 1_000_000;
/** Less than a canvas: it travels with the list, at every change. */
export const MAX_PLAN_CHARS = 100_000;
const MAX_NAME_CHARS = 120;
const ID = /^c-[0-9a-f]{12}$/;

const dir = (): string => join(dataDir(), 'canvases');
const file = (id: string): string => join(dir(), `${id}.json`);

const listeners = new Set<(change: CanvasChange) => void>();

export function onCanvasChange(listener: (change: CanvasChange) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const announce = (change: CanvasChange): void => {
  for (const listener of [...listeners]) listener(change);
};

// Read-modify-write, one at a time: the agent and the user may act together.
let last: Promise<unknown> = Promise.resolve();
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const next = last.then(work, work);
  last = next.catch(() => {});
  return next;
}

/** A name for a tab: one line, not too long. Empty when nothing is left. */
export const cleanName = (name: string): string =>
  name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_CHARS);

export const summaryOf = ({ content, ...summary }: Canvas): CanvasSummary =>
  summary.kind ? { ...summary, content } : summary;

export async function readCanvas(id: string): Promise<Canvas | null> {
  if (!ID.test(id)) return null;
  try {
    return JSON.parse(await readFile(file(id), 'utf8')) as Canvas;
  } catch {
    return null;
  }
}

async function write(canvas: Canvas): Promise<void> {
  await mkdir(dir(), { recursive: true, mode: 0o700 });
  await atomicWriteFile(file(canvas.id), JSON.stringify(canvas));
}

// ponytail: reads every file, contents included; keep an index if someone ends
// up with thousands of canvases.
async function allCanvases(): Promise<Canvas[]> {
  const names = await readdir(dir()).catch(() => [] as string[]);
  const canvases = await Promise.all(
    names.filter((n) => n.endsWith('.json')).map((n) => readCanvas(n.slice(0, -5))),
  );
  return canvases.filter((c): c is Canvas => c !== null);
}

/** The canvases of a conversation, in the order they were made. */
export async function sessionCanvases(sessionId: string): Promise<CanvasSummary[]> {
  const found = (await allCanvases()).filter((c) => c.sessionId === sessionId);
  return found.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(summaryOf);
}

/** What the user saved, the most recently changed first. */
export async function savedCanvases(): Promise<CanvasSummary[]> {
  const found = (await allCanvases()).filter((c) => c.saved);
  return found.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(summaryOf);
}

type Made = Pick<Canvas, 'name' | 'format' | 'content' | 'kind' | 'steps' | 'approval'>;
type NewCanvas = Made & Pick<Canvas, 'sessionId' | 'saved' | 'open'>;

function fresh(from: NewCanvas): Canvas {
  const now = new Date().toISOString();
  return {
    id: `c-${randomBytes(6).toString('hex')}`,
    ...from,
    revision: 1,
    createdAt: now,
    updatedAt: now,
  };
}

export function createCanvas(from: Made & { sessionId: string }): Promise<Canvas> {
  return exclusive(async () => {
    // One question at a time. Checked here, so that two calls together cannot pass.
    const pending =
      from.approval === 'waiting' &&
      (await sessionCanvases(from.sessionId)).find((c) => c.approval === 'waiting');
    if (pending)
      throw new Error(
        `the plan "${pending.name}" (${pending.id}) is still waiting for the user's answer. Change that one with plan_update, or, if the user no longer wants it, drop it with plan_discard first.`,
      );
    const canvas = fresh({ ...from, saved: false, open: true });
    await write(canvas);
    announce({ sessionId: canvas.sessionId, show: canvas.id });
    return canvas;
  });
}

/** Change a canvas. `edit` gets the stored one and returns what changes, or
 *  throws; null when the canvas does not exist. */
export function changeCanvas(
  id: string,
  edit: (canvas: Canvas) => Partial<Made & Pick<Canvas, 'saved' | 'open'>>,
  options: { show?: boolean | ((after: Canvas) => boolean) } = {},
): Promise<Canvas | null> {
  return exclusive(async () => {
    const before = await readCanvas(id);
    if (!before) return null;
    const next = { ...before, ...edit(before) };
    if (
      next.content !== before.content ||
      next.format !== before.format ||
      wordsOf(next.steps) !== wordsOf(before.steps)
    )
      next.revision = before.revision + 1;
    // Opening and closing a tab does not make a canvas more recent.
    if (
      next.revision !== before.revision ||
      next.name !== before.name ||
      next.steps !== before.steps
    )
      next.updatedAt = new Date().toISOString();
    const show = typeof options.show === 'function' ? options.show(next) : options.show;
    // On screen means with a tab.
    if (show) next.open = true;
    await write(next);
    announce({ sessionId: next.sessionId, ...(show ? { show: id } : {}) });
    return next;
  });
}

/** The user's answer to a plan, for the version they read: null when it is not
 *  that any more, or waits for no answer. */
export async function answerPlan(
  id: string,
  revision: number,
  answer: 'given' | 'discarded',
): Promise<Canvas | null> {
  let good = false;
  const canvas = await changeCanvas(id, (plan) => {
    good = plan.approval === 'waiting' && plan.sessionId !== null && plan.revision === revision;
    return good ? { approval: answer } : {};
  });
  return good ? canvas : null;
}

export async function copyCanvas(id: string, name?: string): Promise<Canvas | null> {
  const source = await readCanvas(id);
  if (!source) return null;
  const { kind, steps, approval } = source;
  const copy = fresh({
    name: cleanName(name ?? '') || source.name,
    format: source.format,
    content: source.content,
    ...(kind ? { kind, steps } : {}),
    // Nobody waits for an answer on a copy.
    ...(approval && approval !== 'waiting' ? { approval } : {}),
    sessionId: null,
    saved: true,
    open: false,
  });
  await write(copy);
  announce({ sessionId: null });
  return copy;
}

export function deleteCanvas(id: string): Promise<boolean> {
  return exclusive(async () => {
    const canvas = await readCanvas(id);
    if (!canvas) return false;
    await rm(file(id), { force: true });
    announce({ sessionId: canvas.sessionId });
    return true;
  });
}

/** Its conversation is being deleted: what the user saved stays, on its own. */
export function releaseSessionCanvases(sessionId: string): Promise<void> {
  return exclusive(async () => {
    for (const canvas of await allCanvases()) {
      if (canvas.sessionId !== sessionId) continue;
      if (canvas.saved) await write({ ...canvas, sessionId: null });
      else await rm(file(canvas.id), { force: true });
    }
    announce({ sessionId });
  });
}
