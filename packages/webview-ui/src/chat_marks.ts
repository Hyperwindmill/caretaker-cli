// What the chat list says of each conversation (see ChatMark).

import type { ChatMark, SessionSummary } from './bridge.js';

/** The most pressing first. */
const ORDER: ChatMark[] = ['confirm', 'failed', 'unread', 'working'];

type Marks = Record<string, ChatMark>;

/** The one a closed group shows for all it holds. */
export function pressingMark(sessions: SessionSummary[], marks: Marks): ChatMark | undefined {
  return ORDER.find((mark) => sessions.some((s) => marks[s.id] === mark));
}

/** How many wait for the user, but the one before them. */
export function waitingChats(sessions: SessionSummary[], marks: Marks, seen: string | null): number {
  return sessions.filter((s) => s.id !== seen && marks[s.id] && marks[s.id] !== 'working').length;
}
