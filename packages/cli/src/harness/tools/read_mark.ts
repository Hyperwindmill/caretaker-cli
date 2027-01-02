// What the model has seen of a file, for `write`: not only that it was read in
// this run (ctx.readPaths) but that it is still as it was then. The user, or a
// command, may have changed it since, and a whole new content would undo that.

import { stat } from 'node:fs/promises';
import type { ToolContext } from './types.js';

type Seen = Pick<ToolContext, 'readPaths'>;

const versions = new WeakMap<Set<string>, Map<string, string>>();

/** Undefined when it is not there. */
export const fileVersion = (abs: string): Promise<string | undefined> =>
  stat(abs).then((s) => `${s.mtimeMs}:${s.size}`, () => undefined);

/** `version` is the file's before it was read, or after it was written. */
export function markRead(ctx: Seen, abs: string, version: string | undefined): void {
  ctx.readPaths.add(abs);
  if (version === undefined) return;
  let known = versions.get(ctx.readPaths);
  if (!known) versions.set(ctx.readPaths, (known = new Map()));
  known.set(abs, version);
}

/** False when somebody has changed it since; true also when there is nothing to compare. */
export function asRead(ctx: Seen, abs: string, version: string | undefined): boolean {
  const known = ctx.readPaths.has(abs) ? versions.get(ctx.readPaths)?.get(abs) : undefined;
  return known === undefined || known === version;
}

export function moveMark(ctx: Seen, from: string, to: string): void {
  if (!ctx.readPaths.delete(from)) return;
  markRead(ctx, to, versions.get(ctx.readPaths)?.get(from));
}
