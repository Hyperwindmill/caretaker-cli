import { codedNote } from '../../../lib/coded.js';
import { addTaskMessage, type Task } from '../../../store/db.js';
import type { ProjectConfig } from '../../../types.js';
import { agentDirIn, finalizeDone, projectWorkingDir, runTeardown } from '../../../lib/task_git.js';
import { containerState, removeContainer, startContainer } from '../../../lib/docker.js';

/** The docker layer teardown talks to. A seam so tests can stub it without a
 *  real daemon (the voice_backend.ts pattern). */
export interface TeardownDeps {
  containerState: typeof containerState;
  startContainer: typeof startContainer;
  removeContainer: typeof removeContainer;
  runTeardown: typeof runTeardown;
}

const defaultDeps: TeardownDeps = { containerState, startContainer, removeContainer, runTeardown };

let deps: TeardownDeps = defaultDeps;

/** @internal Test-only: swap the docker/teardown layer. null restores real. */
export function setTeardownDepsForTest(overrides: Partial<TeardownDeps> | null): void {
  deps = overrides ? { ...defaultDeps, ...overrides } : defaultDeps;
}

/** Record one system message on the task — the human-visible audit trail.
 *  Best-effort: a failure to write must never break the removal. */
async function note(task: Task, content: ReturnType<typeof codedNote>): Promise<void> {
  try {
    await addTaskMessage({ taskId: task.id, role: 'assistant', messageType: 'system', ...content });
  } catch (err) {
    console.warn(`[task_teardown] Task #${task.id}: could not record the teardown message:`, err);
  }
}

/** Release what a task worktree holds besides its files: run the project's
 *  teardownCommands (in the container when there is one), then remove the
 *  container. Never throws; does not save the task.
 *
 *  Callers save the task afterwards — releaseTaskEnv mutates `task` by
 *  clearing `dockerContainer` (the container is gone), so an aborted later
 *  step must not leave the store pointing at a dead container. */
export async function releaseTaskEnv(task: Task, project?: ProjectConfig | null): Promise<void> {
  const commands = (project?.teardownCommands || []).filter((c) => c.trim());
  if (task.worktreePath && commands.length) {
    try {
      // Same directory bootstrap runs in: the agent dir inside the worktree
      // (worktree root unless the project is a repo sub-directory). Fall back
      // to the worktree root when that resolution fails (e.g. project dir gone).
      const cwd = project
        ? await agentDirIn(task.worktreePath, projectWorkingDir(project)).catch(() => task.worktreePath!)
        : task.worktreePath;
      const target = await teardownTarget(task);
      if (target.skip) {
        // Not a failure of any one command — the whole list is skipped.
        console.warn(`[task_teardown] Task #${task.id}: skipping the teardown commands — ${target.skip}.`);
        await note(
          task,
          codedNote('task.teardownSkipped', undefined, ` ${target.skip}.\nPer-worktree resources the teardown would have released may remain — release them by hand.`),
        );
      } else {
        const failures = await deps.runTeardown(cwd, commands, target.container);
        if (failures.length) {
          console.warn(
            `[task_teardown] Task #${task.id}: ${failures.length} of ${commands.length} teardown command(s) failed — the worktree is removed anyway.`,
          );
          for (const f of failures) {
            console.warn(`[task_teardown] \`${f.command}\` — exit ${f.exitCode ?? 'timed out'}\n${f.output}`);
          }
          await note(
            task,
            codedNote(
              'task.teardownFailed',
              { failed: failures.length, total: commands.length },
              '\n' +
              failures
                .map((f) => `\n\`${f.command}\` — exit ${f.exitCode ?? 'timed out'}\n\`\`\`\n${f.output}\n\`\`\``)
                .join(''),
            ),
          );
        }
      }
    } catch (err) {
      // Teardown must never block the removal — that is the problem it solves.
      console.warn(`[task_teardown] Task #${task.id}: teardown failed to run:`, err);
    }
  }
  if (task.dockerContainer) {
    try {
      await deps.removeContainer(task.dockerContainer);
    } catch (err) {
      console.warn(`[task_teardown] Task #${task.id}: container removal failed:`, err);
    }
    task.dockerContainer = null;
  }
}

/** Where the teardown entries run: the container name, or a reason to skip.
 *  A paused/blocked task's container is ensured by no tick before the user
 *  discards/deletes it — after a reboot or daemon restart it sits *stopped*
 *  (task containers carry no restart policy), and a stopped container fails
 *  every `docker exec` with "is not running". So a stopped container is
 *  revived first (`docker start` — the keep-alive is `sleep infinity`, so a
 *  plain start brings it back with its mounts intact). When revival is
 *  impossible (absent, or `docker start` failed) the entries are NOT run
 *  host-side: the project chose container isolation precisely so its
 *  teardown touches nothing on the host, and half-failing execs would only
 *  bury the real reason under N confusing failures. One clear skip message
 *  instead; the worktree is removed either way. */
async function teardownTarget(task: Task): Promise<{ container?: string; skip?: string }> {
  const name = task.dockerContainer;
  if (!name) return { container: undefined };
  let state: 'running' | 'stopped' | 'absent';
  try {
    state = await deps.containerState(name);
  } catch {
    state = 'absent';
  }
  if (state === 'running') return { container: name };
  if (state === 'stopped') {
    try {
      await deps.startContainer(name);
      return { container: name };
    } catch (err) {
      console.warn(`[task_teardown] Task #${task.id}: could not start the stopped container ${name}:`, err);
      return { skip: `container \`${name}\` is stopped and could not be started (docker start failed)` };
    }
  }
  return { skip: `container \`${name}\` is gone` };
}

/** releaseTaskEnv + remove the worktree (branch kept). Clears worktreePath;
 *  caller saves. The shared finalize step of every DONE path: gating push →
 *  teardown → container removal → worktree removal. */
export async function finalizeTaskWorktree(task: Task, project?: ProjectConfig | null): Promise<void> {
  await releaseTaskEnv(task, project);
  if (task.worktreePath) await finalizeDone(task.worktreePath);
  task.worktreePath = null;
}
