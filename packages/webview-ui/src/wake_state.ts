// What makes a conversation go on by itself, in words (cli/web/wakes.ts).

import type { PendingWake, WakeEvent } from 'caretaker-types';
import i18n from './i18n/index.js';
import { dayLabel, daysAgo, shortTime } from './message_time.js';

export function wakeLine(event: WakeEvent): string {
  if (event.kind === 'timer') return i18n.t('wake.timer', { note: event.note });
  if (event.kind === 'request') {
    const line = i18n.t(`wake.request.${event.status}`, { title: event.title, context: event.service });
    return event.failed?.length ? `${line}: ${event.failed.join(', ')}` : line;
  }
  const line = i18n.t(`wake.${event.status}`, { title: event.title });
  return event.reason ? `${line}: ${event.reason}` : line;
}

/** `14:30`, with the day when it is not today. */
export function wakeTime(wake: PendingWake, now = new Date()): string {
  const at = new Date(wake.at);
  const time = shortTime(wake.at);
  return daysAgo(at, now) === 0 ? time : `${dayLabel(at, now)}, ${time}`;
}
