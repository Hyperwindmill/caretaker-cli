// The conversations whose agent finished, or failed, while nobody was looking.
// Kept on disk, so that they are the same in every window and after a restart.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from '../../store/json.js';
import { atomicWriteFile } from './scheduler/telegram_window.js';

export type Unread = 'unread' | 'failed';

const file = () => join(dataDir(), 'unread-chats.json');

let loaded: { path: string; chats: Record<string, Unread> } | null = null;
let saving: Promise<void> = Promise.resolve();

/** By session id. */
export function unreadChats(): Readonly<Record<string, Unread>> {
  const path = file();
  if (loaded?.path !== path) {
    let chats: Record<string, Unread> = {};
    try {
      chats = JSON.parse(readFileSync(path, 'utf8')).chats ?? {};
    } catch {
      // None yet, or unreadable: everything counts as read.
    }
    loaded = { path, chats };
  }
  return loaded.chats;
}

/** False when it was so already. */
export function setUnread(sessionId: string, state: Unread | null): boolean {
  const { [sessionId]: before, ...others } = unreadChats();
  if ((before ?? null) === state) return false;
  const { path } = loaded!;
  const chats = state ? { ...others, [sessionId]: state } : others;
  loaded = { path, chats };
  saving = saving
    .then(() => atomicWriteFile(path, JSON.stringify({ chats })))
    .catch((err) => console.warn('[web] unread conversations not saved:', err));
  return true;
}

/** For tests. */
export const unreadSaved = (): Promise<void> => saving;
