// System notifications for the conversations and tasks that want the user (see ChatMark).
// The app's settings turn them on; the browser asks for its own permission.

import type { ChatMark } from './bridge.js';
import { closePushed, pushOn } from './push.js';

export type NoticeMark = Exclude<ChatMark, 'working'>;
type Marks = Record<string, ChatMark>;

/** What to tell after the marks changed: those that want the user only now, but
 *  the one before them. */
export function newNotices(before: Marks, now: Marks, seen: string | null): { id: string; mark: NoticeMark }[] {
  return Object.entries(now).flatMap(([id, mark]) =>
    mark === 'working' || before[id] === mark || id === seen ? [] : [{ id, mark }],
  );
}

/** `unavailable`: browsers have them only on HTTPS and on this computer. */
export type NoticePermission = NotificationPermission | 'unavailable';

export function noticePermission(): NoticePermission {
  return 'Notification' in window && window.isSecureContext ? Notification.permission : 'unavailable';
}

/** Only after a click, or the browser does not ask. */
export async function askNoticePermission(): Promise<NoticePermission> {
  if (noticePermission() === 'default') await Notification.requestPermission();
  return noticePermission();
}

const shown = new Map<string, Notification>();

export function showNotice(id: string, title: string, body: string, onClick: () => void): void {
  if (noticePermission() !== 'granted' || pushOn()) return;
  shown.get(id)?.close();
  try {
    // One for each conversation, also with two windows open.
    const notice = new Notification(title, { body, tag: id });
    notice.onclick = () => {
      notice.close();
      raiseWindow();
      onClick();
    };
    shown.set(id, notice);
  } catch {
    // Chrome on Android has the class and refuses to make one.
  }
}

/** Those of the conversations that no longer want the user. */
export function closeNotices(marks: Marks): void {
  const wanted = (id: string) => !!marks[id] && marks[id] !== 'working';
  void closePushed(wanted).catch(() => {});
  for (const [id, notice] of shown) {
    if (wanted(id)) continue;
    notice.close();
    shown.delete(id);
  }
}

function raiseWindow(): void {
  window.focus();
  // The desktop app's window may be hidden, and only its main process can show it.
  if (navigator.userAgent.includes('Electron/')) window.open('caretaker:show');
}
