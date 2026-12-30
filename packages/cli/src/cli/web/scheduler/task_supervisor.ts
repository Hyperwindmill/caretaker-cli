// The supervisor in a task's cycle. Nobody is there to ask, so whatever is not
// a yes is a no: the agent is told why, and the list goes in the task's thread,
// where the owner can allow a call by writing so. Repeated refusals end the
// cycle and block the task, or it would spend its cycles against a closed door.

import { codedNote } from '../../../lib/coded.js';
import { ConfirmGateState } from '../../../harness/confirm_gate.js';
import { Approvals, CallLog, review, supervisorStatus, type Ruling } from '../../../harness/supervisor/chat.js';
import type { RunCallbacks, RunOptions } from '../../../harness/index.js';
import { userMessage } from '../../../session/store.js';
import type { MessageRecord } from '../../../session/types.js';
import { addTaskMessage, type Task } from '../../../store/db.js';
import type { AgentConfig, ProviderConfig } from '../../../types.js';

/** As many refusals end the cycle: one after the other, or in all. */
const MAX_IN_A_ROW = 3;
const MAX_IN_ALL = 10;

/** How a cycle ends: a refusal not told yet has nothing left to change. */
const LAST_TOOLS = ['complete', 'block', 'yield', 'submit_plan'].map((n) => `mcp__task__task_${n}`);
/** How a cycle keeps its own task: never judged, whatever the policy says. */
const OWN_TOOLS = new Set([
  ...LAST_TOOLS,
  ...['get_state', 'update_checklist_item', 'update_checklist', 'add_message'].map((n) => `mcp__task__task_${n}`),
]);
/** Always judged: they write objectives, which count as the owner's words. */
const OBJECTIVE_TOOLS = new Set(['mcp__task__task_update_details', 'mcp__task__task_create']);

const advice = (reviewing: boolean) =>
  `Do not look for another way to the same effect. Go on without it if you can; ${
    reviewing
      ? 'say in your review what you could not check for this reason.'
      : 'if the task needs it, call task_block and say exactly what the owner has to allow.'
  }`;

/** The wall-clock budget of a run, which stands still while the supervisor
 *  thinks: the wait is not the agent's. */
export interface RunBudget {
  hold(): void;
  resume(): void;
  clear(): void;
}
export function runBudget(ms: number, onEnd: () => void): RunBudget {
  let left = ms;
  let since = Date.now();
  let holds = 0;
  let over = false;
  let timer = setTimeout(onEnd, left);
  return {
    hold() {
      if (holds++ > 0) return;
      clearTimeout(timer);
      left -= Date.now() - since;
    },
    resume() {
      if (--holds > 0 || over) return;
      since = Date.now();
      timer = setTimeout(onEnd, Math.max(0, left));
    },
    clear() {
      over = true;
      clearTimeout(timer);
    },
  };
}

export interface TaskSupervisor {
  /** Goes with the prompt of the cycle. */
  promptNote: string;
  /** Wraps the callbacks of the run. */
  watch(callbacks: RunCallbacks, run: { signal: AbortSignal; budget: RunBudget; stop: () => void }): RunCallbacks;
  /** For an ACP agent, whose protocol gives a refusal no reason. */
  takeQueued?: RunOptions['takeQueued'];
  /** How many refusals ended the cycle; 0 when they did not. */
  stoppedAfter(): number;
  /** Leave the refused calls in the thread, for the owner and the next cycle. */
  saveRefusals(): Promise<void>;
}

/** Null when the agent has no supervisor in tasks. */
export async function taskSupervisor(p: {
  task: Task;
  agent: AgentConfig;
  provider: ProviderConfig;
  /** The owner's messages in the thread. */
  notes: string[];
  workingDir: string;
}): Promise<TaskSupervisor | null> {
  const { task, agent, provider, workingDir } = p;
  if (!(await supervisorStatus(agent.id, true, 'tasks').catch(() => null))) return null;

  const ADVICE = advice(task.status === 'reviewing');
  const isAcp = provider.type === 'acp';
  const gate = new ConfirmGateState(provider.type, agent.confirmTools);
  const log = new CallLog([], isAcp);
  for (const text of [`${task.title}\n\n${task.objective}`, ...p.notes]) log.user(text);
  const approvals = new Approvals();
  const refusals: string[] = [];
  const untold: string[] = [];
  let inARow = 0;
  let stoppedAfter = 0;

  const refuse = (name: string, args: unknown, ruling: Ruling): string => {
    const why = ruling.failed ? `the supervisor gave no answer (${ruling.failed})` : ruling.reason || 'no reason given';
    const shown = JSON.stringify(args ?? {});
    refusals.push(`- ${name} ${shown.length > 300 ? `${shown.slice(0, 300)}…` : shown}: ${why}`);
    const text = `Not run: refused by the supervisor, who answers in the owner's place. Reason: ${why}. ${ADVICE}`;
    if (isAcp) untold.push(`About ${name}: ${text}`);
    return text;
  };

  /** The id too, not the name alone: an ACP agent may put words of its own there. */
  const isOwn = (name: string, args: unknown) =>
    OWN_TOOLS.has(name) && String((args as { task_id?: unknown } | null)?.task_id) === task.id;

  return {
    promptNote: `\n\n**Supervisor:** nobody is here to confirm your calls, so a supervisor judges those that need a confirmation, from the objective and the owner's messages. A refused call does not run. ${ADVICE}`,

    watch: (callbacks, { signal, budget, stop }) => ({
      ...callbacks,
      onToolCall: (id, name, args) => {
        log.call(id, name, args);
        if (LAST_TOOLS.includes(name)) untold.length = 0;
        callbacks.onToolCall?.(id, name, args);
      },
      onMessage: (record) => callbacks.onMessage?.(approvals.mark(record)),
      confirmTool: async (id, name, args, subAgents) => {
        const call = subAgents?.length ? log.subAgentCall(name, args) : log.pending(id, name, args);
        if (isOwn(name, args)) return 'once';
        if (!gate.needsAsk(name, subAgents) && !OBJECTIVE_TOOLS.has(name)) return 'once';
        if (stoppedAfter > 0) return 'reject';
        budget.hold();
        const ruling = await review({ where: 'tasks', agent, provider, log, call, workingDir, signal }).finally(budget.resume);
        if (signal.aborted) return 'reject';
        if (!ruling) return 'once'; // turned off in the meantime
        if (ruling.decision === 'allow') {
          inARow = 0;
          approvals.add(log.shownAs(id, call), { tool: name, reason: ruling.reason });
          return 'once';
        }
        call.notRun = true;
        const refused = refuse(name, args, ruling);
        if (++inARow >= MAX_IN_A_ROW || refusals.length >= MAX_IN_ALL) {
          stoppedAfter = refusals.length;
          stop();
        }
        return { refused };
      },
    }),

    ...(isAcp
      ? {
          takeQueued: async (): Promise<MessageRecord | null> =>
            untold.length > 0 ? userMessage(untold.splice(0).join('\n\n')) : null,
        }
      : {}),

    stoppedAfter: () => stoppedAfter,

    saveRefusals: async () => {
      if (refusals.length === 0) return;
      await addTaskMessage({
        taskId: task.id,
        role: 'assistant',
        messageType: 'chat',
        agentLabel: 'Supervisor',
        ...codedNote('task.supervisorRefused', undefined, `\n\n${refusals.join('\n')}`),
      });
    },
  };
}
