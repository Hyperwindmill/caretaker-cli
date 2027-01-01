// What a person does to a task, from its page (server.ts) or through a chat that
// coordinates (coordinator/tools.ts).

import { loadConfig } from '../../store/json.js';
import { saveTask, type Task } from '../../store/db.js';
import { abortRunningTask } from './scheduler/locks.js';
import { taskGoesOn, toldTask } from './wakes.js';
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
