// Path sandbox for fs tools. Ported from caretaker server's
// src/mcp/fs_sandbox.ts. Symlinks are intentionally NOT followed for the
// check — this is a "soft jail" that protects against accidental escapes
// (`..` traversal, absolute paths outside the working dir), not a security
// boundary against an adversarial filesystem.

import * as path from 'node:path';
import type { ToolContext } from './types.js';

export class OutsideRootError extends Error {
  code = 'EOUTSIDE_ROOT';
  constructor(root: string, candidate: string) {
    super(`Path "${candidate}" is outside the working directory "${root}"`);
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

/** A path a file tool was given: relative to the working directory and inside
 *  it, or absolute and inside the agent's own folder. */
export function resolveToolPath(ctx: Roots, candidate: string): string {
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

/** Whether a path is one of the folders themselves, which no tool may remove. */
export function isRoot(ctx: Roots, abs: string): boolean {
  return [ctx.workingDir, ctx.agentDir].some((dir) => dir !== undefined && path.resolve(dir) === abs);
}
