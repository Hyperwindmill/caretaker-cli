import { addTaskMessage, type Task } from '../../../store/db.js';
import type { ProjectConfig } from '../../../types.js';
import { agentDirIn, finalizeDone, projectWorkingDir, runTeardown } from '../../../lib/task_git.js';
import { removeContainer } from '../../../lib/docker.js';

/** Release what a task worktree holds besides its files: run the project's
 *  teardownCommands (in the container when there is one), then remove the
 *  container. Never throws; does not save the task.
 *
 *  Callers save the task afterwards — releaseTaskEnv mutates `task` by
 *  clearing `dockerContainer` (the container is gone), so an aborted later
 *  step must not leave the store pointing at a dead container. */
export async function releaseTaskEnv(task: Task, project?: ProjectConfig | null): Promise<void> {
  try {
    const commands = (project?.teardownCommands || []).filter((c) => c.trim());
    if (task.worktreePath && commands.length) {
      // Same directory bootstrap runs in: the agent dir inside the worktree
      // (worktree root unless the project is a repo sub-directory). Fall back
      // to the worktree root when that resolution fails (e.g. project dir gone).
      const cwd = project
        ? await agentDirIn(task.worktreePath, projectWorkingDir(project)).catch(() => task.worktreePath!)
        : task.worktreePath;
      const failures = await runTeardown(cwd, commands, task.dockerContainer || undefined);
      if (failures.length) {
        console.warn(
          `[task_teardown] Task #${task.id}: ${failures.length} of ${commands.length} teardown command(s) failed — the worktree is removed anyway.`,
        );
        for (const f of failures) {
          console.warn(`[task_teardown] \`${f.command}\` — exit ${f.exitCode ?? 'timed out'}\n${f.output}`);
        }
        try {
          await addTaskMessage({
            taskId: task.id,
            role: 'assistant',
            messageType: 'system',
            content:
              `Teardown: ${failures.length} of ${commands.length} command(s) failed — the worktree is removed anyway.\n` +
              failures
                .map(
                  (f) =>
                    `\n\`${f.command}\` — exit ${f.exitCode ?? 'timed out'}\n\`\`\`\n${f.output}\n\`\`\``,
                )
                .join(''),
          });
        } catch (err) {
          console.warn(`[task_teardown] Task #${task.id}: could not record the teardown failure message:`, err);
        }
      }
    }
  } catch (err) {
    // Teardown must never block the removal — that is the problem it solves.
    console.warn(`[task_teardown] Task #${task.id}: teardown failed to run:`, err);
  }
  if (task.dockerContainer) {
    try {
      await removeContainer(task.dockerContainer);
    } catch (err) {
      console.warn(`[task_teardown] Task #${task.id}: container removal failed:`, err);
    }
    task.dockerContainer = null;
  }
}

/** releaseTaskEnv + remove the worktree (branch kept). Clears worktreePath;
 *  caller saves. The shared finalize step of every DONE path: gating push →
 *  teardown → container removal → worktree removal. */
export async function finalizeTaskWorktree(task: Task, project?: ProjectConfig | null): Promise<void> {
  await releaseTaskEnv(task, project);
  if (task.worktreePath) await finalizeDone(task.worktreePath);
  task.worktreePath = null;
}
