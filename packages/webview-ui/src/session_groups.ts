// Groups the sidebar's conversations by the day of their last message. Pure.

import type { SessionSummary } from './bridge.js';
import { daysAgo } from './message_time.js';

/** `maxDays`: the oldest a conversation may be, in calendar days. The ids are
 *  saved in ui-state.json (`collapsedSessionGroups`): do not rename them. */
const GROUPS = [
  { id: 'today', label: 'Today', maxDays: 0 },
  { id: 'yesterday', label: 'Yesterday', maxDays: 1 },
  { id: 'week', label: 'Previous 7 days', maxDays: 7 },
  { id: 'month', label: 'Previous 30 days', maxDays: 30 },
  { id: 'older', label: 'Older', maxDays: Infinity },
];

export interface SessionGroup {
  id: string;
  label: string;
  sessions: SessionSummary[];
}

/** Non-empty groups, newest first; the order inside a group is the input's.
 *  A date in the future counts as today, a malformed one as older. */
export function groupSessions(sessions: SessionSummary[], now: Date): SessionGroup[] {
  const groups = GROUPS.map(({ id, label }) => ({ id, label, sessions: [] as SessionSummary[] }));
  for (const session of sessions) {
    const days = daysAgo(new Date(session.updatedAt), now);
    const index = GROUPS.findIndex((g) => days <= g.maxDays);
    groups[index === -1 ? GROUPS.length - 1 : index]!.sessions.push(session);
  }
  return groups.filter((g) => g.sessions.length > 0);
}
