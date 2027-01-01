// Groups the sidebar's conversations: the pinned ones, then a group for each
// project or directory, and in each of them the day of the last message. Pure.

import type { ChatFolder, OpenTask, SessionSummary } from './bridge.js';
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
  id: 'pinned' | 'archived' | (typeof GROUPS)[number]['id'];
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
  tasks: OpenTask[];
}

/** `recent`: the folder with the latest message, or task, first. */
export type FolderOrder = 'recent' | 'name';

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** The folder of a task's project; one with no directory of its own is not among `folders`. */
export function taskFolder(task: OpenTask, folders: ChatFolder[]): ChatFolder {
  const key = `project:${task.projectId}`;
  return folders.find((f) => f.key === key) ?? { key, name: task.projectName, path: '', project: true };
}

/** By folder, "no folder" last. The order inside a folder is the input's. */
export function groupByFolder(
  sessions: SessionSummary[],
  folders: ChatFolder[],
  order: FolderOrder = 'recent',
  tasks: OpenTask[] = [],
): FolderGroup[] {
  const groups = new Map<string, FolderGroup>();
  const groupOf = (folder: ChatFolder) => {
    let group = groups.get(folder.key);
    if (!group) groups.set(folder.key, (group = { folder, sessions: [], tasks: [] }));
    return group;
  };
  for (const s of sessions) {
    groupOf(folders.find((f) => f.key === (s.folder ?? '')) ?? { ...folderOf(s.dir ?? '', []), key: s.folder ?? '' }).sessions.push(s);
  }
  for (const task of tasks) groupOf(taskFolder(task, folders)).tasks.push(task);
  const latest = (g: FolderGroup) => [...g.sessions.map((s) => s.updatedAt), ...g.tasks.map((t) => t.createdAt)].sort().at(-1) ?? '';
  return [...groups.values()].sort(
    (a, b) =>
      Number(!a.folder.key) - Number(!b.folder.key) ||
      (order === 'name' ? collator.compare(a.folder.name, b.folder.name) : latest(b).localeCompare(latest(a))),
  );
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The conversations with every word of `query` in the title or in the name of
 *  their folder. A word with a slash is looked for in the path: a plain one
 *  would find `home` or the user's name in all of them. */
export function searchSessions(
  sessions: SessionSummary[],
  folderName: (session: SessionSummary) => string,
  query: string,
): SessionSummary[] {
  return sessions.filter((s) => matches(query, `${s.title}\n${folderName(s)}`, s.dir));
}

/** The tasks, by title and project. */
export function searchTasks(tasks: OpenTask[], query: string): OpenTask[] {
  return tasks.filter((t) => matches(query, `${t.title}\n${t.projectName}`));
}

function matches(query: string, names: string, path = ''): boolean {
  const words = plain(query).split(/\s+/).filter(Boolean);
  const inNames = plain(names);
  return words.every((w) => inNames.includes(w) || (/[/\\]/.test(w) && plain(path).includes(w)));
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
