// Path sandbox for fs tools. Ported from caretaker server's
// src/mcp/fs_sandbox.ts. A path must be inside as written and also once its
// symlinks are followed. It is still a "soft jail" against accidental escapes,
// not a security boundary: a link made between the check and the use gets
// through, and `bash` is not held by it.

import { lstatSync, readlinkSync, realpathSync } from 'node:fs';
import * as path from 'node:path';
import type { ToolContext } from './types.js';

export class OutsideRootError extends Error {
  code = 'EOUTSIDE_ROOT';
  constructor(root: string, candidate: string, throughLink = false) {
    super(
      throughLink
        ? `Path "${candidate}" leads outside the working directory "${root}" through a symbolic link`
        : `Path "${candidate}" is outside the working directory "${root}"`,
    );
  }
}

export function assertWithinRoot(root: string, candidate: string): string {
  const absRoot = path.resolve(root);
  const absCandidate = path.isAbsolute(candidate)
    ? path.resolve(candidate)
    : path.resolve(absRoot, candidate);
  const rel = path.relative(absRoot, absCandidate);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new OutsideRootError(absRoot, candidate);
  }
  return absCandidate;
}

type Roots = Pick<ToolContext, 'workingDir' | 'agentDir'>;

/** For the `path` parameters of the file tools. */
export const OR_AGENT_DIR = ', or the absolute path of something in agent_dir when <runtime-info> names one';

const MAX_LINKS = 40;

/** Where a path really is. What does not exist yet is placed in the real
 *  directory that would hold it, or where a link to nothing points, since a
 *  write would create it there. Undefined for links that go round in circles. */
function realPathOf(abs: string, links = 0): string | undefined {
  try {
    return realpathSync.native(abs);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ELOOP' || links > MAX_LINKS) return undefined;
  }
  const parent = path.dirname(abs);
  if (parent === abs) return abs;
  const dir = realPathOf(parent, links);
  if (dir === undefined) return undefined;
  const here = path.join(dir, path.basename(abs));
  let target: string;
  try {
    if (!lstatSync(here).isSymbolicLink()) return here;
    target = readlinkSync(here);
  } catch {
    return here;
  }
  return realPathOf(path.resolve(dir, target), links + 1);
}

/** Where the entry itself is: only the links on the way to it are followed. */
function realEntryOf(abs: string): string | undefined {
  const dir = realPathOf(path.dirname(abs));
  return dir === undefined ? undefined : path.join(dir, path.basename(abs));
}

function isInside(root: string, abs: string): boolean {
  const rel = path.relative(root, abs);
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function realRoots(ctx: Roots): string[] {
  return [ctx.workingDir, ctx.agentDir].flatMap((dir) => (dir ? (realPathOf(path.resolve(dir)) ?? []) : []));
}

/** For what a search finds: whether a file is really inside one of the folders.
 *  A pattern can climb out with `..`, and a search goes through links. */
export function insideRoots(ctx: Roots): (abs: string) => boolean {
  const roots = realRoots(ctx);
  return (abs) => {
    const real = realPathOf(abs);
    return real !== undefined && roots.some((root) => isInside(root, real));
  };
}

function pathAsWritten(ctx: Roots, candidate: string): string {
  try {
    return assertWithinRoot(ctx.workingDir, candidate);
  } catch (err) {
    if (!ctx.agentDir || !path.isAbsolute(candidate)) throw err;
    try {
      return assertWithinRoot(ctx.agentDir, candidate);
    } catch {
      throw err;
    }
  }
}

function resolveIn(ctx: Roots, candidate: string, realOf: (abs: string) => string | undefined): string {
  const abs = pathAsWritten(ctx, candidate);
  // The folders themselves may be links: their owner chose them.
  if ([ctx.workingDir, ctx.agentDir].some((dir) => dir && path.resolve(dir) === abs)) return abs;
  const real = realOf(abs);
  if (real === undefined || !realRoots(ctx).some((root) => isInside(root, real))) {
    throw new OutsideRootError(path.resolve(ctx.workingDir), candidate, true);
  }
  return abs;
}

/** A path a file tool was given: relative to the working directory and inside
 *  it, or absolute and inside the agent's own folder. Links may lead from one
 *  to the other, never outside both. */
export function resolveToolPath(ctx: Roots, candidate: string): string {
  return resolveIn(ctx, candidate, realPathOf);
}

/** The same for a tool that acts on the entry and not on what it points to
 *  (delete, move): a link that leads outside can be removed or renamed. */
export function resolveToolEntry(ctx: Roots, candidate: string): string {
  return resolveIn(ctx, candidate, realEntryOf);
}

/** Whether a path is one of the folders themselves, which no tool may remove. */
export function isRoot(ctx: Roots, abs: string): boolean {
  if ([ctx.workingDir, ctx.agentDir].some((dir) => dir !== undefined && path.resolve(dir) === abs)) return true;
  const entry = realEntryOf(abs);
  return entry !== undefined && realRoots(ctx).includes(entry);
}
