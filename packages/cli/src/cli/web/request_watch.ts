// The pull and merge requests of the finished tasks, read again from their site
// every minute while they are open, and given what the task did since: the site does not call caretaker, which may
// not be reachable from it. What changes goes on the task, and from there to its
// card (open_tasks.ts) and to the chat that started it (wakes.ts).

import { codedNote } from '../../lib/coded.js';
import { branchCommit, requestNow, sendCommits } from '../../lib/task_request.js';
import { addTaskMessage, getTaskById, runQuery, saveTask, type Task } from '../../store/db.js';
import { loadConfig } from '../../store/json.js';
import type { ProjectConfig } from '../../types.js';
import { syncingProjects } from './scheduler/locks.js';

const EVERY_MS = 60_000;
const MAX_WAIT_MS = 30 * 60_000;

/** A task at work changes the request by itself, and its record is its cycle's. */
const followed = (task: Task): boolean =>
  task.status === 'done' && !task.lockedAt && !task.archived && !!task.request && (task.request.now?.state ?? 'open') === 'open';

async function follow(task: Task, project: ProjectConfig): Promise<void> {
  const now = await requestNow(project, task.request!.number, task.request!.sent);
  const commit = await branchCommit(project, task.branch!);
  // What the task did since is for the request that is open.
  const given = !commit || commit === task.request!.commit;
  if (now.state === 'open' && !given && !syncingProjects.has(project.id)) {
    syncingProjects.add(project.id);
    try {
      await sendCommits(project, task.branch!, commit);
    } finally {
      syncingProjects.delete(project.id);
    }
    const fresh = await getTaskById(task.id);
    if (fresh?.request?.url !== task.request!.url) return;
    // What the site says of the commit before no longer matters.
    const { now: _, ...request } = fresh.request;
    await saveTask({ ...fresh, request: { ...request, commit } });
    return;
  }
  // Commits it was not given are not in what was merged.
  const merged = now.state === 'merged' && given;
  const fresh = await getTaskById(task.id);
  if (!fresh || !followed(fresh) || fresh.request!.url !== task.request!.url) return;
  if (JSON.stringify(fresh.request!.now) === JSON.stringify(now)) return;
  fresh.request = { ...fresh.request!, base: now.base, now };
  const news = merged && !fresh.merged;
  // A project with its own address is brought up to date before each new task.
  if (news) fresh.merged = { into: now.base, commit: fresh.request.commit, ...(project.repositoryUrl?.trim() ? {} : { pull: true as const }) };
  await saveTask(fresh);
  if (!news) return;
  const note = fresh.merged!.pull ? codedNote('task.requestMergedPull', { into: now.base }) : codedNote('task.merged', { into: now.base });
  await addTaskMessage({ taskId: task.id, role: 'assistant', messageType: 'system', ...note });
}

/** By task, after a failure: when to ask again, twice as late each time. */
const waiting = new Map<string, { until: number; ms: number }>();

/** One reading of every open request. */
export async function followRequests(at = Date.now()): Promise<void> {
  const tasks = ((await runQuery('SELECT * FROM tasks')) as Task[]).filter(followed);
  if (tasks.length === 0) return;
  const projects = (await loadConfig()).projects ?? [];
  for (const task of tasks) {
    const project = projects.find((p) => p.id === task.projectId);
    const wait = waiting.get(task.id);
    if (!project || !task.branch || (wait && wait.until > at)) continue;
    try {
      await follow(task, project);
      waiting.delete(task.id);
    } catch (err) {
      const ms = Math.min((wait?.ms ?? EVERY_MS) * 2, MAX_WAIT_MS);
      waiting.set(task.id, { until: at + ms, ms });
      if (!wait) console.warn(`[web] the request of task ${task.id} could not be read:`, err instanceof Error ? err.message : err);
    }
  }
}

let timer: NodeJS.Timeout | null = null;

export function startFollowingRequests(): void {
  stopFollowingRequests();
  let busy = false;
  const look = () => {
    if (busy) return;
    busy = true;
    followRequests()
      .catch((err) => console.warn('[web] following the requests failed:', err))
      .finally(() => (busy = false));
  };
  look();
  timer = setInterval(look, EVERY_MS);
  timer.unref();
}
export function stopFollowingRequests(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
