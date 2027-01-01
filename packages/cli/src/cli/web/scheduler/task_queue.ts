// Which task runs next, and how many at once. The scheduler looks every 15 s;
// a task a chat started does not wait for it (`kickTasks`).

import { resolve } from 'node:path';
import type { Task } from '../../../store/db.js';
import { isGitRepo, projectWorkingDir } from '../../../lib/task_git.js';
import type { AgentConfig, CaretakerConfig } from '../../../types.js';
import { resolveRoleAgent } from './task_roles.js';

/** Cycles of tasks started by chats that run together, unless set otherwise. */
export const DEFAULT_CHAT_CYCLES = 2;

export const chatCycles = (config: Pick<CaretakerConfig, 'coordinator'>): number => {
  const n = config.coordinator?.maxCycles;
  return typeof n === 'number' && n >= 1 ? Math.floor(n) : DEFAULT_CHAT_CYCLES;
};

export interface RunningCycle {
  fromChat: boolean;
  /** The folder it works in when that is the project's own: one at a time there. */
  dir: string | null;
}
/** By task id: what the cycles in flight hold. */
export const runningCycles = new Map<string, RunningCycle>();

/** The oldest task that may start now. Pure. */
export function pickTask(
  tasks: readonly Task[],
  running: ReadonlyMap<string, RunningCycle>,
  dirOf: (task: Task) => string | null,
  maxFromChats: number,
): Task | undefined {
  const cycles = [...running.values()];
  const full = cycles.filter((c) => c.fromChat).length >= maxFromChats;
  const held = new Set(cycles.map((c) => c.dir));
  return [...tasks]
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
    .find((t) => {
      if (running.has(t.id) || (full && t.origin)) return false;
      const dir = dirOf(t);
      return !dir || !held.has(dir);
    });
}

/** The folders of the tasks that work in their project's own, by task id: those
 *  in a repository have a worktree each. */
export async function sharedDirs(
  tasks: readonly Task[],
  config: Pick<CaretakerConfig, 'projects'>,
  agents: AgentConfig[],
): Promise<Map<string, string>> {
  const repos = new Map<string, Promise<boolean>>();
  const out = new Map<string, string>();
  for (const task of tasks) {
    if (task.worktreePath) continue;
    const project = config.projects?.find((p) => p.id === task.projectId);
    // A remote one is cloned first: a repository in any case.
    if (!project || project.repositoryUrl?.trim()) continue;
    const dir = resolve(projectWorkingDir(project) || resolveRoleAgent('developer', task, project, agents)?.workingDir || process.cwd());
    if (!repos.has(dir)) repos.set(dir, isGitRepo(dir));
    if (!(await repos.get(dir))) out.set(task.id, dir);
  }
  return out;
}

type Kick = (only: (task: Task) => boolean) => void;
let kick: Kick | null = null;

/** Set while the scheduler is on: nothing starts without it. */
export function setTaskKick(fn: Kick | null): void {
  kick = fn;
}

/** Look at once for a task to start: this one, or any that a chat started. */
export function kickTasks(taskId?: string): void {
  kick?.((t) => (taskId ? t.id === taskId : !!t.origin));
}
