// What a person does to a task, from its page (server.ts) or through a chat that
// coordinates (coordinator/tools.ts).

import { loadConfig } from '../../store/json.js';
import { addTaskMessage, getTaskById, saveTask, type Task } from '../../store/db.js';
import { CodedError, codedNote } from '../../lib/coded.js';
import { mergeBranch, previewMerge, type MergePreview, type MergeTarget } from '../../lib/task_merge.js';
import type { ProjectConfig } from '../../types.js';
import { abortRunningTask, runningTasks, syncingProjects } from './scheduler/locks.js';
import { taskGoesOn, toldTask, userWrote } from './wakes.js';
import { activationStatus } from './scheduler/task_roles.js';

/** Start, unpause, unblock or reopen. */
export async function wakeTask(task: Task): Promise<void> {
  const project = (await loadConfig()).projects?.find((p) => p.id === task.projectId);
  task.status = await activationStatus(task, project);
  task.blockedReason = null;
  task.noProgressCount = 0;
  task.updatedAt = new Date().toISOString();
  await saveTask(task);
  taskGoesOn(task.id);
}

/** Any status in which it does not run. The cycle in flight ends now: an
 *  off-the-rails agent must not go on until the next one. */
export async function stopTask(task: Task, status: Task['status']): Promise<void> {
  task.status = status;
  // Whoever stops it knows: its chat is not woken for this.
  toldTask(task.id, status);
  abortRunningTask(task.id);
  task.updatedAt = new Date().toISOString();
  await saveTask(task);
}

/** The project and the branch of a task whose work may be merged. */
async function mergeable(task: Task): Promise<{ project: ProjectConfig; branch: string }> {
  if (task.status !== 'done') throw new CodedError('error.mergeNotDone');
  // Its last cycle is still putting the worktree away.
  if (task.lockedAt || runningTasks.has(`task_db_${task.id}`)) throw new CodedError('error.taskRunning');
  const project = (await loadConfig()).projects?.find((p) => p.id === task.projectId);
  if (!project || !task.branch) throw new CodedError('error.mergeNoRepo');
  return { project, branch: task.branch };
}

export async function taskMergePreview(task: Task): Promise<MergePreview & { project: ProjectConfig }> {
  const { project, branch } = await mergeable(task);
  return { ...(await previewMerge(project, branch)), project };
}

/** Only ever a person's click: no agent has a tool for it. */
export async function mergeTask(task: Task, seen: MergeTarget): Promise<void> {
  const { project, branch } = await mergeable(task);
  if (syncingProjects.has(project.id)) throw new CodedError('error.mergeBusy');
  syncingProjects.add(project.id);
  try {
    await mergeBranch(project, branch, seen);
  } finally {
    syncingProjects.delete(project.id);
  }
  // As it is now: merging takes time, and it may have been reopened.
  const now = await getTaskById(task.id);
  if (now?.status === 'done') {
    now.merged = { into: seen.into, commit: seen.commit };
    now.updatedAt = new Date().toISOString();
    await saveTask(now);
  }
  await addTaskMessage({ taskId: task.id, role: 'assistant', messageType: 'system', ...codedNote('task.merged', { into: seen.into }) });
  if (task.origin) userWrote(task.origin.sessionId);
}
