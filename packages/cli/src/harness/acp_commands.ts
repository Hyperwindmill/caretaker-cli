// The slash commands an ACP agent advertises (`available_commands_update`).
// They arrive only once a session is up, which in caretaker is after the first
// message, so the last list is kept on disk and offered in new chats: one per
// agent and directory, since a project can have commands of its own, and one per
// agent for the directories it has not worked in yet.

import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { atomicWriteFile } from '../cli/web/scheduler/telegram_window.js';
import { dataDir } from '../store/json.js';
import type { SlashEntry } from '../types.js';

type Saved = { provider: string; entries: SlashEntry[] };

const listeners = new Set<(agentId: string) => void>();

/** Called with the agent's id after its list changed. */
export function onAcpCommands(listener: (agentId: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const file = (agentId: string, dir?: string) => {
  const name = encodeURIComponent(agentId);
  const inDir = dir ? join(name, createHash('sha256').update(dir).digest('hex').slice(0, 32)) : name;
  return join(dataDir(), 'cache', 'acp-commands', `${inDir}.json`);
};

/** The last list `provider` sent for the agent in `dir` (anywhere, without it), or
 *  null when it never sent one. */
export async function loadAcpCommands(agentId: string, provider: string, dir?: string): Promise<SlashEntry[] | null> {
  try {
    const saved = JSON.parse(await readFile(file(agentId, dir), 'utf8')) as Saved;
    return saved.provider === provider && Array.isArray(saved.entries) ? saved.entries : null;
  } catch {
    return null;
  }
}

// One write at a time, so that the last list received is the one that stays.
let writes: Promise<void> = Promise.resolve();

export function saveAcpCommands(agentId: string, provider: string, commands: unknown, dir?: string): Promise<void> {
  const entries: SlashEntry[] = [];
  for (const c of Array.isArray(commands) ? commands : []) {
    if (typeof c?.name !== 'string' || !/^\S+$/.test(c.name)) continue;
    entries.push({
      kind: 'command',
      name: c.name,
      ...(c.description ? { description: String(c.description) } : {}),
      ...(c.input?.hint ? { argumentHint: String(c.input.hint) } : {}),
      source: provider,
    });
  }
  writes = writes
    .then(async () => {
      let changed = false;
      for (const where of dir ? [undefined, dir] : [undefined]) {
        if (JSON.stringify(await loadAcpCommands(agentId, provider, where)) === JSON.stringify(entries)) continue;
        await mkdir(dirname(file(agentId, where)), { recursive: true });
        await atomicWriteFile(file(agentId, where), JSON.stringify({ provider, entries } satisfies Saved));
        changed = true;
      }
      if (!changed) return;
      for (const listener of listeners) listener(agentId);
    })
    .catch((err) => console.warn('[acp] failed to save the agent commands:', err));
  return writes;
}

/** Whether a prompt launches one of the agent's own commands. Until the agent
 *  has sent its list, anything shaped like `/name` counts. */
export function isAcpCommand(prompt: string, known: SlashEntry[] | null): boolean {
  const name = /^\/([^\s/]+)(?=\s|$)/.exec(prompt)?.[1];
  return name !== undefined && (known === null || known.some((e) => e.name === name));
}
