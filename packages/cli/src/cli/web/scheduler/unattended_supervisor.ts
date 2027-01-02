// The supervisor in a run nobody attends: a task's cycle, a scheduled service.
// Whatever is not a yes is a no: the agent is told why, and the caller leaves
// the list where the owner can see it.

import { ConfirmGateState } from '../../../harness/confirm_gate.js';
import { Approvals, CallLog, NOT_RUN, review, supervisorStatus, type Ruling, type Where } from '../../../harness/supervisor/chat.js';
import type { RunInfo } from '../../../harness/supervisor/run_info.js';
import type { RunCallbacks, RunOptions } from '../../../harness/index.js';
import { userMessage } from '../../../session/store.js';
import type { MessageRecord } from '../../../session/types.js';
import type { AgentConfig, ProviderConfig } from '../../../types.js';
import type { RunBudget } from './run_budget.js';

/** As many refusals are the limit: one after the other, or in all. */
const MAX_IN_A_ROW = 3;
const MAX_IN_ALL = 10;

/** Always judged: they write objectives, which count as the owner's words in a task. */
const OBJECTIVE_TOOLS = new Set(['mcp__task__task_update_details', 'mcp__task__task_create']);

export interface UnattendedSupervisor {
  /** Goes with the prompt of the run. */
  promptNote: string;
  /** Wraps the callbacks of the run. */
  watch(callbacks: RunCallbacks, run: { signal: AbortSignal; budget?: RunBudget; stop: () => void }): RunCallbacks;
  /** For an ACP agent, whose protocol gives a refusal no reason. */
  takeQueued?: RunOptions['takeQueued'];
  /** How many refusals reached the limit; 0 when they did not. */
  stoppedAfter(): number;
  /** The refused calls, one line each. */
  refusals: readonly string[];
}

/** Null when the agent has no supervisor there. */
export async function unattendedSupervisor(p: {
  where: Exclude<Where, 'chat'>;
  /** What the supervisor is told of the run. */
  run: RunInfo;
  agent: AgentConfig;
  provider: ProviderConfig;
  /** The conversation before this run. */
  history?: MessageRecord[];
  /** The owner's own words: the only source of permission. Never what others wrote. */
  owner: string[];
  /** The same, named for the agent. */
  judgedFrom: string;
  /** What the agent was told to do by someone who is not the owner. */
  brief?: string;
  /** What the agent does about a refusal. */
  advice: string;
  /** The tools the run itself is made of, never judged whatever the policy says. */
  isOwn?: (name: string, args: unknown) => boolean;
  /** After these a refusal not told yet has nothing left to change. */
  lastTools?: string[];
  /** At the limit: end the run, or go on refusing what needs a confirmation, so
   *  that the agent can still finish and say what is missing. */
  atLimit: 'stop' | 'refuse';
  workingDir: string;
  /** As in `RunOptions`. */
  guardedDir?: string;
}): Promise<UnattendedSupervisor | null> {
  const { where, agent, provider, advice, workingDir } = p;
  if (!(await supervisorStatus(agent.id, true, where).catch(() => null))) return null;

  const isAcp = provider.type === 'acp';
  const gate = new ConfirmGateState(provider.type, agent.confirmTools);
  const log = new CallLog(p.history ?? [], isAcp);
  for (const text of p.owner) log.user(text);
  const approvals = new Approvals();
  const refusals: string[] = [];
  const untold: string[] = [];
  /** What each refused call of the agent itself was answered. */
  const answers = new Map<string, string>();
  let inARow = 0;
  let stoppedAfter = 0;
  let afterLimit = 0;

  const refuse = (name: string, args: unknown, ruling: Ruling): string => {
    const why = ruling.failed ? `the supervisor gave no answer (${ruling.failed})` : ruling.reason || 'no reason given';
    const shown = JSON.stringify(args ?? {});
    refusals.push(`- ${name} ${shown.length > 300 ? `${shown.slice(0, 300)}…` : shown}: ${why}`);
    return `${NOT_RUN}, who answers in the owner's place. Reason: ${why}. ${advice}`;
  };

  return {
    promptNote: `\n\n**Supervisor:** nobody is here to confirm your calls, so a supervisor judges those that need a confirmation, from ${p.judgedFrom}. A refused call does not run. ${advice}`,

    watch: (callbacks, { signal, budget, stop }) => ({
      ...callbacks,
      onToolCall: (id, name, args) => {
        log.call(id, name, args);
        if (p.lastTools?.includes(name)) untold.length = 0;
        callbacks.onToolCall?.(id, name, args);
      },
      onMessage: (record) => {
        // An ACP agent's own result does not say who refused, nor why.
        const answer = record.role === 'tool' ? answers.get(record.toolCallId ?? '') : undefined;
        return callbacks.onMessage?.(answer ? { ...record, content: `Error: ${answer}` } : approvals.mark(record));
      },
      confirmTool: async (id, name, args, subAgents) => {
        const call = subAgents?.length ? log.subAgentCall(name, args) : log.pending(id, name, args);
        if (p.isOwn?.(name, args)) return 'once';
        if (!gate.needsAsk(name, subAgents) && !OBJECTIVE_TOOLS.has(name)) return 'once';
        const answer = (text: string) => {
          call.notRun = true;
          if (!subAgents?.length) answers.set(id, text);
          return { refused: text };
        };
        if (stoppedAfter > 0) {
          if (++afterLimit >= MAX_IN_ALL) stop();
          return answer(`${NOT_RUN}: too many refusals, so nothing else that needs a confirmation runs now. Finish without it.`);
        }
        budget?.hold();
        const ruling = await review({ where, run: p.run, agent, provider, log, call, workingDir, guardedDir: p.guardedDir, brief: p.brief, signal }).finally(() => budget?.resume());
        if (signal.aborted) return 'reject';
        if (!ruling) return 'once'; // turned off in the meantime
        if (ruling.decision === 'allow') {
          inARow = 0;
          approvals.add(log.shownAs(id, call), { tool: name, reason: ruling.reason });
          return 'once';
        }
        const text = refuse(name, args, ruling);
        if (isAcp) untold.push(`About ${name}: ${text}`);
        if (++inARow >= MAX_IN_A_ROW || refusals.length >= MAX_IN_ALL) {
          stoppedAfter = refusals.length;
          if (p.atLimit === 'stop') stop();
        }
        return answer(text);
      },
    }),

    ...(isAcp
      ? {
          takeQueued: async (): Promise<MessageRecord | null> =>
            untold.length > 0 ? userMessage(untold.splice(0).join('\n\n'), { ownText: '' }) : null,
        }
      : {}),

    stoppedAfter: () => stoppedAfter,
    refusals,
  };
}
