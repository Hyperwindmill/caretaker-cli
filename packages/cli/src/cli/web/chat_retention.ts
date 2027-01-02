// What happens by itself to the conversations nobody has written in for a while
// (`chatRetention` in caretaker.json): into the archive, or deleted.

import { readFile } from 'node:fs/promises';
import { deleteSession, listForAgent, setSessionArchived } from '../../session/store.js';
import { loadAgents, loadConfig, setSessionPinned, uiStatePath } from '../../store/json.js';
import { closeSessionTerminals, sessionTerminals } from '../../terminal/terminals.js';
import { removeChatContainer } from './chat_container.js';
import { closeWorktree } from './chat_worktree.js';
import { chatInUse, chatsChanged, endChat } from './live_chat.js';
import { unreadChats } from './unread_chats.js';
import { awaitsWake, forgetWakes } from './wakes.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_MS = 60 * 60 * 1000;
/** After the start: what was due meanwhile wakes its conversation first. */
const FIRST_CHECK_MS = 60 * 1000;

/** With all that belongs to it. */
export async function removeChat(agentId: string, sessionId: string): Promise<void> {
  forgetWakes(sessionId);
  await endChat(sessionId);
  await closeSessionTerminals(sessionId);
  await closeWorktree(agentId, sessionId);
  await deleteSession(agentId, sessionId);
  await removeChatContainer(sessionId);
  await setSessionPinned(agentId, sessionId, false);
}

/** A file that cannot be read stops the check, or the pinned ones would be lost with it. */
async function pinnedChats(): Promise<string[]> {
  const raw = await readFile(uiStatePath(), 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return '{}';
    throw err;
  });
  return JSON.parse(raw).pinnedSessions ?? [];
}

/** Returns how many were archived or deleted. Left alone: the pinned ones, those
 *  open or at work, those with a terminal, those with something not read yet or still to come, and
 *  those in the archive already, which only the user deletes. */
async function check(now: number): Promise<number> {
  const retention = (await loadConfig()).chatRetention;
  if (!retention || !(retention.days >= 1)) return 0;
  const before = now - retention.days * DAY_MS;
  let count = 0;
  for (const agent of await loadAgents()) {
    for (const { meta, updatedAt } of await listForAgent(agent.id)) {
      const { id } = meta;
      if (Math.max(updatedAt.getTime(), Date.parse(meta.restoredAt ?? '') || 0) >= before) continue;
      // Read again for each: the user may be pinning one right now.
      if ((await pinnedChats()).includes(`${agent.id}/${id}`) || chatInUse(id) || unreadChats()[id] || awaitsWake(id) || sessionTerminals(id).length > 0) continue;
      try {
        if (retention.action === 'delete') await removeChat(agent.id, id);
        else {
          await closeWorktree(agent.id, id);
          await setSessionArchived({ agentId: agent.id, id }, true);
          await removeChatContainer(id);
        }
        count++;
      } catch (err) {
        console.warn(`[web] old conversation ${id} left as it is:`, err);
      }
    }
  }
  if (count > 0) {
    console.log(`[web] ${count} old conversation(s) ${retention.action === 'delete' ? 'deleted' : 'archived'}`);
    chatsChanged(true);
  }
  return count;
}

let last: Promise<unknown> = Promise.resolve();
/** One at a time. */
export function applyRetention(now = Date.now()): Promise<number> {
  const done = last.then(() => check(now));
  last = done.catch((err) => console.warn('[web] old conversations not checked:', err));
  return done;
}

let timer: NodeJS.Timeout | undefined;

export function startRetention(): void {
  stopRetention();
  const next = (ms: number) => {
    timer = setTimeout(() => {
      void applyRetention().catch(() => {});
      next(CHECK_MS);
    }, ms);
    timer.unref();
  };
  next(FIRST_CHECK_MS);
}

export function stopRetention(): void {
  clearTimeout(timer);
}
