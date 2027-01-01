// Which directory a conversation works in. Since conversations are listed by
// folder each one says its own, but the older ones worked wherever their agent's
// folder happened to be. The folder each agent had when this was introduced is
// kept in `session-folders.json` and stays theirs, so that giving an agent
// another folder does not move its past conversations.

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWriteFile } from '../cli/web/scheduler/telegram_window.js';
import { loadAgents } from '../store/json.js';
import type { AgentConfig } from '../types.js';
import { dataDir, sessionsRoot, settleFirstMeta } from './store.js';
import type { SessionMetaRecord } from './types.js';

type Folders = Record<string, string>;

const file = () => join(dataDir(), 'session-folders.json');

let loaded: { path: string; folders: Promise<Folders> } | null = null;

/** By agent id. The first call ever writes it, and settles the older files. */
export function legacyFolders(): Promise<Folders> {
  const path = file();
  if (loaded?.path !== path) {
    const folders = load(path);
    loaded = { path, folders };
    // Tried again by the next caller.
    folders.catch(() => {
      loaded = null;
    });
  }
  return loaded!.folders;
}

async function load(path: string): Promise<Folders> {
  try {
    return JSON.parse(await readFile(path, 'utf8')).agents ?? {};
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const agents = Object.fromEntries((await loadAgents()).map((a) => [a.id, a.workingDir?.trim() ?? '']));
  for (const agentId of await readdir(sessionsRoot()).catch(() => [])) {
    for (const name of await readdir(join(sessionsRoot(), agentId)).catch(() => [])) {
      if (!name.endsWith('.jsonl')) continue;
      await settleFirstMeta(agentId, name.slice(0, -'.jsonl'.length)).catch((err) =>
        console.warn(`[session] ${name} left as it is:`, err),
      );
    }
  }
  await atomicWriteFile(path, JSON.stringify({ agents }));
  return agents;
}

/** The directory the conversation works in, '' when it has none. */
export async function sessionDir(
  meta: Pick<SessionMetaRecord, 'workingDir' | 'agentId'>,
  agent: Pick<AgentConfig, 'workingDir'> | undefined,
): Promise<string> {
  return meta.workingDir ?? (await legacyFolders())[meta.agentId] ?? agent?.workingDir?.trim() ?? '';
}

/** The folder it belongs to: where it works, or what its worktree was made from. */
export async function sessionHome(
  meta: Pick<SessionMetaRecord, 'workingDir' | 'agentId' | 'worktree'>,
  agent: Pick<AgentConfig, 'workingDir'> | undefined,
): Promise<string> {
  return meta.worktree?.from ?? sessionDir(meta, agent);
}
