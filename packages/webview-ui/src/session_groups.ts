// Groups the sidebar's conversations: the pinned ones, then a group for each
// project or directory, and in each of them the day of the last message. Pure.

import type { ChatFolder, SessionSummary } from './bridge.js';
import { daysAgo } from './message_time.js';

/** `maxDays`: the oldest a conversation may be, in calendar days. The ids are
 *  saved in ui-state.json (`collapsedSessionGroups`): do not rename them. */
const GROUPS = [
  { id: 'today', maxDays: 0 },
  { id: 'yesterday', maxDays: 1 },
  { id: 'week', maxDays: 7 },
  { id: 'month', maxDays: 30 },
  { id: 'older', maxDays: Infinity },
] as const;

export interface SessionGroup {
  id: 'pinned' | (typeof GROUPS)[number]['id'];
  sessions: SessionSummary[];
}

/** Non-empty groups, pinned first and then newest first; the order inside a group is the input's.
 *  A date in the future counts as today, a malformed one as older. */
export function groupSessions(sessions: SessionSummary[], isPinned: (session: SessionSummary) => boolean, now: Date): SessionGroup[] {
  const pinned: SessionGroup = { id: 'pinned', sessions: [] };
  const groups = GROUPS.map(({ id }) => ({ id, sessions: [] as SessionSummary[] }));
  for (const session of sessions) {
    if (isPinned(session)) {
      pinned.sessions.push(session);
      continue;
    }
    const days = daysAgo(new Date(session.updatedAt), now);
    const index = GROUPS.findIndex((g) => days <= g.maxDays);
    groups[index === -1 ? GROUPS.length - 1 : index]!.sessions.push(session);
  }
  return [pinned, ...groups].filter((g) => g.sessions.length > 0);
}

export interface FolderGroup {
  folder: ChatFolder;
  sessions: SessionSummary[];
}

/** By folder, the one with the latest message first and "no folder" last. Expects
 *  `sessions` newest first, as the server sends them. */
export function groupByFolder(sessions: SessionSummary[], folders: ChatFolder[]): FolderGroup[] {
  const groups = new Map<string, FolderGroup>();
  for (const session of sessions) {
    const key = session.folder ?? '';
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { folder: folders.find((f) => f.key === key) ?? folderOf(session.dir ?? '', []), sessions: [] }));
    group.sessions.push(session);
  }
  return [...groups.values()].sort((a, b) => Number(!a.folder.key) - Number(!b.folder.key));
}

const separator = (path: string) => (path.includes('\\') ? '\\' : '/');

/** The folder a directory belongs to, by the rule the server lists them with. */
export function folderOf(dir: string, folders: ChatFolder[]): ChatFolder {
  const path = dir.length > 1 ? dir.replace(/[/\\]+$/, '') : dir;
  const project = folders
    .filter((f) => f.project && (path === f.path || path.startsWith(f.path + separator(f.path))))
    .sort((a, b) => b.path.length - a.path.length)[0];
  return (
    project ??
    folders.find((f) => f.key === path) ?? { key: path, name: path.split(/[/\\]/).pop() || path, path }
  );
}

/** Its folder's name, with the rest of the path when it is inside a project. */
export function dirLabel(dir: string, folders: ChatFolder[]): string {
  const folder = folderOf(dir, folders);
  const rest = folder.project ? dir.slice(folder.path.length).replace(/[/\\]+$/, '') : '';
  return folder.name + rest;
}

/** The agent that last wrote in a folder. */
export function lastAgentIn(folder: string, sessions: SessionSummary[]): string | undefined {
  return sessions.find((s) => s.folder === folder)?.agentId;
}
