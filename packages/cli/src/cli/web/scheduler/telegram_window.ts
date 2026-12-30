import { existsSync } from 'node:fs';
import { writeFile, readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';

import type { ToolAttachmentRecord } from '../../../session/types.js';
import { schedulerLogsDir, ensureSchedulerLogsDir } from './logs.js';

/** How long a caption-less image waits for text in a cold chat. */
export const HOLD_MS = 180_000;
/** How recently the chat must have flushed to count as warm. */
export const WARM_MS = 120_000;
export const MAX_ENTRIES = 20;
/** A Telegram media group holds up to 10 items; a full album must survive. */
export const MAX_IMAGES = 10;

/** One received Telegram message, with its images already on disk. */
export interface PendingEntry {
  updateId: number;
  /** "@user", first_name, or "unknown". */
  fromLabel: string;
  /** msg.text ?? msg.caption, trimmed; absent when empty. */
  text?: string;
  /** The Telegram user who wrote the text; absent when it is forwarded, or an inline bot's. */
  authorId?: number;
  attachments: ToolAttachmentRecord[];
}

/** The accumulation window of a single chat. */
export interface PendingChat {
  chatId: number;
  /** title ?? username ?? String(chatId). */
  chatLabel: string;
  chatType: string;
  entries: PendingEntry[];
  /** ms epoch of the oldest buffered entry. */
  firstAt: number;
  /** ms epoch of the last flush for this chat. */
  lastFlushAt?: number;
}

export interface PendingState {
  v: 1;
  chats: Record<string, PendingChat>;
}

export type FlushDecision = 'flush' | 'hold' | 'idle';

/** The session every message of a chat lands in, on every surface that touches it. */
export function telegramSessionId(chatId: number): string {
  return `telegram_${chatId}`;
}

/**
 * Whether the window should be delivered now. Text always goes straight
 * through; an image on its own waits for a caption, unless the chat flushed
 * recently enough that the agent already has the context in its history.
 */
export function decideFlush(chat: PendingChat, now: number): FlushDecision {
  if (chat.entries.length === 0) return 'idle';
  if (chat.entries.some((e) => !!e.text)) return 'flush';
  if (chat.lastFlushAt !== undefined && now - chat.lastFlushAt < WARM_MS) return 'flush';
  if (now - chat.firstAt >= HOLD_MS) return 'flush';
  return 'hold';
}

function imageCount(chat: PendingChat): number {
  return chat.entries.reduce((n, e) => n + e.attachments.length, 0);
}

/**
 * Whether one more message would overflow the window. The image cap applies
 * only to a message that carries an image: refusing the text typed under a
 * full album would drop the very question that flushes the window.
 */
export function isAtCapacity(chat: PendingChat, incomingHasImage: boolean): boolean {
  if (chat.entries.length >= MAX_ENTRIES) return true;
  return incomingHasImage && imageCount(chat) >= MAX_IMAGES;
}

export function noTextLine(count: number): string {
  return count === 1
    ? '(The user sent an image without writing anything.)'
    : `(The user sent ${count} images without writing anything.)`;
}

/**
 * The single user turn a flushed window becomes. One entry from one sender
 * reproduces the legacy format byte for byte.
 */
export function buildMergedPrompt(chat: PendingChat, isNewSession: boolean): string {
  const chatBlock = `Chat: ${chat.chatLabel} (id: ${chat.chatId}, type: ${chat.chatType})`;
  const senders = new Set(chat.entries.map((e) => e.fromLabel));

  if (senders.size <= 1) {
    const from = chat.entries[0]?.fromLabel ?? 'unknown';
    const header = isNewSession ? `From: ${from}\n${chatBlock}` : `From: ${from}`;
    const texts = chat.entries.map((e) => e.text).filter((t): t is string => !!t);
    const body = texts.length > 0 ? texts.join('\n\n') : noTextLine(imageCount(chat));
    return `${header}\n\n${body}`;
  }

  // Mixed senders: the agent needs to know who said what, so each entry
  // carries its own From line and the chat block moves to the top.
  const blocks = chat.entries.map(
    (e) => `From: ${e.fromLabel}\n\n${e.text || noTextLine(e.attachments.length || 1)}`,
  );
  return (isNewSession ? `${chatBlock}\n\n` : '') + blocks.join('\n\n');
}

export function pendingStatePath(taskId: string): string {
  return join(schedulerLogsDir(), `${taskId}.pending.json`);
}

/**
 * tmp + rename, with the Windows-style transient lock retry. Shared with
 * saveTelegramOffset so the retry policy lives in one place.
 */
export async function atomicWriteFile(path: string, contents: string | Uint8Array): Promise<void> {
  const tmpPath = `${path}.tmp.${process.pid}.${Date.now()}`;
  await writeFile(tmpPath, contents, 'utf8');

  const maxAttempts = process.platform === 'win32' ? 5 : 1;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await rename(tmpPath, path);
      return;
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException).code;
      const retryable = code === 'EACCES' || code === 'EPERM' || code === 'EBUSY';
      if (attempt === maxAttempts || !retryable) break;
      await new Promise((r) => setTimeout(r, 50 * 2 ** (attempt - 1)));
    }
  }
  throw lastErr;
}

function isUsableChat(chat: unknown): chat is PendingChat {
  const c = chat as PendingChat | null;
  return (
    !!c &&
    typeof c === 'object' &&
    typeof c.chatId === 'number' &&
    typeof c.firstAt === 'number' &&
    Array.isArray(c.entries) &&
    c.entries.every((e) => !!e && Array.isArray(e.attachments))
  );
}

/**
 * The buffer must survive a restart: the Telegram offset is committed before
 * an entry is buffered, so losing the file loses the message. Anything
 * unreadable degrades to an empty window rather than wedging the poller.
 */
export async function loadPendingState(taskId: string): Promise<PendingState> {
  const path = pendingStatePath(taskId);
  if (!existsSync(path)) return { v: 1, chats: {} };
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8'));
    if (!parsed || parsed.v !== 1 || typeof parsed.chats !== 'object' || parsed.chats === null) {
      console.error(`[scheduler/telegram] Unusable pending state at ${path}, starting empty`);
      return { v: 1, chats: {} };
    }
    // A structurally valid file can still hold a broken chat record. Dropping
    // the bad ones self-heals on the next save; letting one through throws on
    // every tick, and since the offset is already committed that loses every
    // incoming message silently and forever.
    const chats: Record<string, PendingChat> = {};
    for (const [key, chat] of Object.entries(parsed.chats as Record<string, unknown>)) {
      if (isUsableChat(chat)) {
        chats[key] = chat;
      } else {
        console.error(`[scheduler/telegram] Dropping malformed chat record ${key} in ${path}`);
      }
    }
    return { v: 1, chats };
  } catch (err) {
    console.error(`[scheduler/telegram] Failed to read pending state ${path}:`, err);
    return { v: 1, chats: {} };
  }
}

export async function savePendingState(taskId: string, state: PendingState): Promise<void> {
  await ensureSchedulerLogsDir();
  await atomicWriteFile(pendingStatePath(taskId), JSON.stringify(state));
}
