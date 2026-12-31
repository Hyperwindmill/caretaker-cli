// The agent's own folder (`AgentConfig.workingDir`). It holds the agent's own
// files, first of all those its system prompt cites with `@`, and is the working
// directory only of a run that was given no other. Wherever the agent works, the
// file tools reach it too.

import { realpath, stat } from 'node:fs/promises';
import * as path from 'node:path';

function contains(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/** The agent's folder when this run reaches it besides its working directory;
 *  undefined when there is none on disk, or it is the working directory itself.
 *  `guarded` is a directory the run must leave alone (the checkout a task's
 *  worktree was made from): a folder that overlaps it is out of reach. */
export async function reachableAgentDir(
  agentDir: string | undefined,
  workingDir: string,
  guarded?: string,
): Promise<string | undefined> {
  const own = agentDir?.trim();
  if (!own || !path.isAbsolute(own)) return undefined;
  const dir = path.resolve(own);
  if (dir === path.resolve(workingDir)) return undefined;
  if (!(await stat(dir).then((s) => s.isDirectory(), () => false))) return undefined;
  if (guarded) {
    const [a, b] = await Promise.all([dir, guarded].map((d) => realpath(d).catch(() => path.resolve(d))));
    if (contains(a, b) || contains(b, a)) return undefined;
  }
  return dir;
}

/** What an external agent, which gets no <runtime-info>, is told about it. */
export function agentDirNote(agentDir: string | undefined): string {
  return agentDir
    ? `<agent-dir path="${agentDir}">\nThis folder is yours: it holds your own files, and you can read and write there. The work itself happens in the working directory.\n</agent-dir>`
    : '';
}
