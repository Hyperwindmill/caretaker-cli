// What the chat list says of each conversation (see ChatMark).

import type { ChatMark, OpenTask, SessionSummary } from './bridge.js';

/** The most pressing first. */
const ORDER: ChatMark[] = ['confirm', 'failed', 'unread', 'working'];

type Marks = Record<string, ChatMark>;

/** The one a closed group shows for all it holds. */
export function pressingMark(sessions: SessionSummary[], marks: Marks, tasks: OpenTask[] = []): ChatMark | undefined {
  return ORDER.find((mark) => sessions.some((s) => marks[s.id] === mark) || tasks.some((t) => t.mark === mark));
}

/** How many wait for the user, but the one before them. */
export function waitingChats(sessions: SessionSummary[], marks: Marks, seen: string | null): number {
  return sessions.filter((s) => s.id !== seen && marks[s.id] && marks[s.id] !== 'working').length;
}

/** Not those a chat started: it is the chat that wants the user. */
export function waitingTasks(tasks: OpenTask[]): number {
  return tasks.filter((t) => !t.fromChat && t.mark && t.mark !== 'working').length;
}

/** A task among the marks of the conversations, for the notices. */
export const taskKey = (id: string): string => `task:${id}`;

export function taskMarks(tasks: OpenTask[]): Marks {
  return Object.fromEntries(tasks.flatMap((t) => (t.mark && !t.fromChat ? [[taskKey(t.id), t.mark]] : [])));
}
