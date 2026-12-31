// The conversations whose agent finished, or failed, while nobody was looking,
// and the tasks that ended and were not opened since. Kept on disk, so that
// they are the same in every window and after a restart.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from '../../store/json.js';
import { atomicWriteFile } from './scheduler/telegram_window.js';

export type Unread = 'unread' | 'failed';
/** By session id, and by task id. */
type Saved = { chats: Record<string, Unread>; tasks: Record<string, Unread> };

const file = () => join(dataDir(), 'unread-chats.json');

let loaded: (Saved & { path: string }) | null = null;
let saving: Promise<void> = Promise.resolve();

function load(): Saved & { path: string } {
  const path = file();
  if (loaded?.path !== path) {
    let saved: Partial<Saved> = {};
    try {
      saved = JSON.parse(readFileSync(path, 'utf8')) ?? {};
    } catch {
      // None yet, or unreadable: everything counts as read.
    }
    loaded = { path, chats: saved.chats ?? {}, tasks: saved.tasks ?? {} };
  }
  return loaded;
}

export const unreadChats = (): Readonly<Saved['chats']> => load().chats;
export const unreadTasks = (): Readonly<Saved['tasks']> => load().tasks;

/** False when it was so already. */
export function setUnread(id: string, state: Unread | null, kind: keyof Saved = 'chats'): boolean {
  const { [id]: before, ...others } = load()[kind];
  if ((before ?? null) === state) return false;
  loaded = { ...load(), [kind]: state ? { ...others, [id]: state } : others };
  const { path, chats, tasks } = loaded;
  saving = saving
    .then(() => atomicWriteFile(path, JSON.stringify({ chats, tasks })))
    .catch((err) => console.warn('[web] unread conversations not saved:', err));
  return true;
}

/** For tests. */
export const unreadSaved = (): Promise<void> => saving;
