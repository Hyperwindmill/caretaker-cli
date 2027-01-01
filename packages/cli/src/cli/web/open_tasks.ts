// The tasks shown in the chat list: those still open, and the finished ones
// the user has not opened yet.

import { mkdirSync, watch, type FSWatcher } from 'node:fs';
import { loadAgents, loadConfig } from '../../store/json.js';
import { dbStoreDir, runQuery, type Task } from '../../store/db.js';
import type { AgentConfig, ProjectConfig } from '../../types.js';
import type { FinishedTask, OpenTask } from 'webview-ui/bridge';
import { resolveRoleAgent } from './scheduler/task_roles.js';
import { setUnread, unreadTasks } from './unread_chats.js';
import { existsSync } from 'node:fs';
import { sessionFile } from '../../session/store.js';
import { wakeTasks } from './wakes.js';

/** What asks for the user first, then what goes on by itself. */
const ORDER: Task['status'][] = ['blocked', 'done', 'active', 'planning', 'reviewing', 'draft', 'paused'];
const RUNNING = ['active', 'planning', 'reviewing'];
const rank = (t: OpenTask) => (t.mark === 'working' ? ORDER.indexOf('active') : ORDER.indexOf(t.status));

/** The chat that started it is still there, and tells the user how it goes. */
const hasChat = (t: Task): boolean => !!t.origin && existsSync(sessionFile(t.origin.agentId, t.origin.sessionId));

/** A task of a project that is gone is left out. */
export function openTasks(
  tasks: Task[],
  projects: ProjectConfig[],
  agents: AgentConfig[],
  unread: Readonly<Record<string, unknown>>,
): OpenTask[] {
  return tasks
    .flatMap((t): OpenTask[] => {
      const project = projects.find((p) => p.id === t.projectId);
      if (!project || t.archived || (t.status === 'done' && !unread[t.id])) return [];
      const role = t.status === 'planning' ? 'planner' : t.status === 'reviewing' ? 'reviewer' : 'developer';
      const mark = t.status === 'blocked' ? 'confirm' : t.status === 'done' ? 'unread' : RUNNING.includes(t.status) ? 'working' : undefined;
      return [
        {
          id: t.id,
          title: t.title,
          projectId: t.projectId,
          projectName: project.name,
          status: t.status,
          steps: t.checklist.length,
          stepsDone: t.checklist.filter((i) => i.status === 'done' || i.status === 'skipped').length,
          agentId: resolveRoleAgent(role, t, project, agents)?.id,
          createdAt: t.createdAt,
          ...(t.status === 'blocked' && t.blockedReason ? { reason: t.blockedReason.slice(0, 300) } : {}),
          ...(mark ? { mark } : {}),
          ...(hasChat(t) ? { fromChat: true as const } : {}),
        },
      ];
    })
    .sort((a, b) => rank(a) - rank(b) || b.createdAt.localeCompare(a.createdAt));
}

/** The last status seen of each. A task is rewritten by deleting it first, so
 *  one that is missing for a moment keeps its own. */
const statuses = new Map<string, Task['status']>();
type Finished = FinishedTask[];
type Listener = (tasks: OpenTask[], finished: Finished) => void;
const listeners = new Set<Listener>();
/** Null until they are read: an empty list would make the old ones look new. */
let current: { tasks: OpenTask[]; finished: Finished } | null = null;

export async function refreshOpenTasks(): Promise<void> {
  const [tasks, config, agents] = await Promise.all([runQuery('SELECT * FROM tasks') as Promise<Task[]>, loadConfig(), loadAgents()]);
  for (const t of tasks) {
    const before = statuses.get(t.id);
    if (t.status !== 'done') setUnread(t.id, null, 'tasks');
    // Not those that were done before this server started, nor those whose chat tells it.
    else if (before && before !== 'done' && !hasChat(t)) setUnread(t.id, 'unread', 'tasks');
    statuses.set(t.id, t.status);
  }
  wakeTasks(tasks);
  const next = {
    tasks: openTasks(tasks, config.projects ?? [], agents, unreadTasks()),
    finished: tasks
      .filter((t) => t.origin && !t.archived && t.status === 'done')
      .map(({ id, projectId, merged, request }) => ({ id, projectId, ...(merged ? { merged: merged.into, ...(merged.pull ? { pull: true as const } : {}) } : {}), ...(request ? { request } : {}) }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
  if (JSON.stringify(next) === JSON.stringify(current)) return;
  current = next;
  listeners.forEach((listener) => listener(next.tasks, next.finished));
}

export async function readTask(id: string): Promise<void> {
  if (setUnread(id, null, 'tasks')) await refreshOpenTasks();
}

/** `finished`: those a chat started, for its cards. Told as soon as they are known, then at every change. */
export function onOpenTasks(listener: Listener): () => void {
  listeners.add(listener);
  if (current) listener(current.tasks, current.finished);
  return () => void listeners.delete(listener);
}

let watcher: FSWatcher | null = null;
let timer: NodeJS.Timeout | undefined;

/** Follows the file, because other processes write tasks too (`caretaker mcp`). */
export function startOpenTasks(): void {
  const soon = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      refreshOpenTasks().catch((err) => {
        // Another process may be half way through writing it.
        console.warn('[web] open tasks not read:', err);
        soon(2000);
      });
    }, ms);
    timer.unref();
  };
  stopOpenTasks();
  mkdirSync(dbStoreDir(), { recursive: true, mode: 0o700 });
  try {
    watcher = watch(dbStoreDir(), (_event, file) => {
      if (!file || file === 'tasks.json') soon(200);
    });
    watcher.on('error', (err) => console.warn('[web] tasks not followed:', err));
  } catch (err) {
    console.warn('[web] tasks not followed:', err);
  }
  soon(0);
}

export function stopOpenTasks(): void {
  clearTimeout(timer);
  watcher?.close();
  watcher = null;
}
