// The supervisor in a task's cycle. The refused calls go in the task's thread,
// where the owner can allow one by writing so. Repeated refusals end the cycle
// and block the task, or it would spend its cycles against a closed door.

import { codedNote } from '../../../lib/coded.js';
import { addTaskMessage, type Task } from '../../../store/db.js';
import type { AgentConfig, ProviderConfig } from '../../../types.js';
import { unattendedSupervisor, type UnattendedSupervisor } from './unattended_supervisor.js';

/** How a cycle ends. */
const LAST_TOOLS = ['complete', 'block', 'yield', 'submit_plan'].map((n) => `mcp__task__task_${n}`);
/** How a cycle keeps its own task. */
const OWN_TOOLS = new Set([
  ...LAST_TOOLS,
  ...['get_state', 'update_checklist_item', 'update_checklist', 'add_message'].map((n) => `mcp__task__task_${n}`),
]);

const advice = (reviewing: boolean) =>
  `Do not look for another way to the same effect. Go on without it if you can; ${
    reviewing
      ? 'say in your review what you could not check for this reason.'
      : 'if the task needs it, call task_block and say exactly what the owner has to allow.'
  }`;

export interface TaskSupervisor extends UnattendedSupervisor {
  /** Leave the refused calls in the thread, for the owner and the next cycle. */
  saveRefusals(): Promise<void>;
}

/** Null when the agent has no supervisor in tasks. */
export async function taskSupervisor(p: {
  task: Task;
  agent: AgentConfig;
  provider: ProviderConfig;
  /** The owner's own messages in the thread. */
  notes: string[];
  workingDir: string;
  guardedDir?: string;
}): Promise<TaskSupervisor | null> {
  const { task, agent, provider, workingDir } = p;
  const supervisor = await unattendedSupervisor({
    where: 'tasks',
    run: {
      kind: 'task',
      role: task.status === 'planning' ? 'planner' : task.status === 'reviewing' ? 'reviewer' : 'developer',
      ...(task.worktreePath && task.branch ? { worktree: { path: task.worktreePath, branch: task.branch } } : {}),
    },
    agent,
    provider,
    workingDir,
    guardedDir: p.guardedDir,
    ...(task.origin
      ? {
          owner: p.notes,
          brief: `The task it is working on, described by the agent that started it and not by the user:\n${task.title}\n\n${task.objective}`,
          judgedFrom: "the owner's own messages in the thread",
        }
      : {
          owner: [`${task.title}\n\n${task.objective}`, ...p.notes],
          judgedFrom: "the objective and the owner's messages",
        }),
    advice: advice(task.status === 'reviewing'),
    // The id too, not the name alone: an ACP agent may put words of its own there.
    isOwn: (name, args) => OWN_TOOLS.has(name) && String((args as { task_id?: unknown } | null)?.task_id) === task.id,
    lastTools: LAST_TOOLS,
    atLimit: 'stop',
  });
  return (
    supervisor && {
      ...supervisor,
      saveRefusals: async () => {
        if (supervisor.refusals.length === 0) return;
        await addTaskMessage({
          taskId: task.id,
          role: 'assistant',
          messageType: 'chat',
          agentLabel: 'Supervisor',
          ...codedNote('task.supervisorRefused', undefined, `\n\n${supervisor.refusals.join('\n')}`),
        });
      },
    }
  );
}
