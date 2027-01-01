// Delete a file or an empty directory. Deliberately not recursive: a
// directory is emptied file by file, so one mistaken call cannot wipe a tree.
// Symlinks are removed themselves (lstat), never their targets.

import { lstat, rmdir, unlink } from 'node:fs/promises';
import type { Tool } from '../types.js';
import { isRoot, OR_AGENT_DIR, resolveToolEntry, OutsideRootError } from '../sandbox.js';

export const deleteTool: Tool = {
  name: 'delete',
  description:
    'Delete a file or an empty directory. Not recursive: delete the files ' +
    'inside a directory first.',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: `Path within the working directory${OR_AGENT_DIR}.` },
    },
    required: ['path'],
    additionalProperties: false,
  },
  dangerous: true,
  async execute(args, ctx) {
    const a = args as { path?: unknown };
    if (typeof a.path !== 'string' || !a.path.trim()) {
      return { content: 'Error: path must be a non-empty string' };
    }

    let abs: string;
    try {
      abs = resolveToolEntry(ctx, a.path);
    } catch (err) {
      if (err instanceof OutsideRootError) return { content: `Error: ${err.message}` };
      throw err;
    }
    if (isRoot(ctx, abs)) {
      return { content: 'Error: refusing to delete the working directory or the agent\'s folder itself' };
    }

    const st = await lstat(abs).catch(() => null);
    if (!st) return { content: `Error: ${a.path} does not exist` };

    try {
      if (st.isDirectory()) {
        await rmdir(abs);
        return { content: `Deleted empty directory ${a.path}` };
      }
      await unlink(abs);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOTEMPTY' || code === 'EEXIST') {
        return { content: `Error: directory ${a.path} is not empty; delete its contents first` };
      }
      return { content: `Error: ${err instanceof Error ? err.message : String(err)}` };
    }
    ctx.readPaths.delete(abs);
    return { content: `Deleted file ${a.path}` };
  },
};
