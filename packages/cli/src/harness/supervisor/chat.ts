// The supervisor at work: who judges, what they are shown, and what happens
// with the answer. A chat keeps its confirm gate and its cards; it asks here
// first, and shows the card when the answer is not "allow". A run nobody attends
// (`unattended_supervisor.ts`) refuses instead.

import { reachableAgentDir } from '../agent_dir.js';
import type { AgentConfig, CaretakerConfig, ProviderConfig, SupervisedCall } from '../../types.js';
import type { MessageRecord } from '../../session/index.js';
import { loadAgents, loadConfig } from '../../store/json.js';
import { runText, type RunInfo } from './run_info.js';
import { noteVerdict, readiness, warmUp, type Readiness } from './standby.js';
import { asJudge, supervise, TASK_RULES, type Entry, type NoVerdict, type PastCall, type Verdict } from './supervisor.js';

/** `unavailable`: no model can judge. `no-args`: an external agent did not say what it wants to do. */
export type SupervisorFailure = NoVerdict | 'unavailable' | 'no-args';
export type Ruling = Verdict & { failed?: SupervisorFailure; detail?: string };

type Judge = { agent: AgentConfig; provider: ProviderConfig };

const isExternal = (p: ProviderConfig | undefined): boolean => p?.type === 'claude-code' || p?.type === 'acp';

/** Whether the agent can have a supervisor: `claude -p` never asks caretaker. */
export const canBeSupervised = (provider: ProviderConfig | undefined): boolean =>
  !!provider && provider.type !== 'claude-code';

/** Chats, autonomous tasks and scheduled services are turned on apart. */
export type Where = 'chat' | 'tasks' | 'services';

/** The agent's own choice, else the general one, else off. */
export const supervisorOn = (
  config: CaretakerConfig,
  agent: AgentConfig,
  provider: ProviderConfig | undefined,
  where: Where = 'chat',
): boolean => {
  const key = where === 'chat' ? 'enabled' : where;
  return canBeSupervised(provider) && (agent.supervisor?.[key] ?? config.supervisor?.[key] ?? false);
};

/** Who judges: the chosen agent, or the supervised agent's own model with none
 *  of its instructions nor its reasoning level. Null when it is gone, or on `claude -p`. */
export function supervisorJudge(
  config: CaretakerConfig,
  agents: AgentConfig[],
  agent: AgentConfig,
  provider: ProviderConfig,
): Judge | null {
  const id = agent.supervisor?.agentId ?? config.supervisor?.agentId;
  if (!id) return { agent: { ...agent, systemPrompt: '', reasoning: undefined }, provider };
  const judge = agents.find((a) => a.id === id);
  const judgeProvider = config.providers.find((p) => p.name === judge?.provider);
  return judge && canBeSupervised(judgeProvider) && judgeProvider ? { agent: judge, provider: judgeProvider } : null;
}

export type SupervisorStatus = Readiness | { state: 'failed'; failed: 'unavailable' };

/** How ready the agent's supervisor is, as the settings on disk have it; null
 *  when it is off. `wake` also has it start what it needs to answer at once;
 *  `on` is the conversation's own choice, as in `review`. */
export async function supervisorStatus(
  agentId: string,
  wake = false,
  where: Where = 'chat',
  on?: boolean,
): Promise<SupervisorStatus | null> {
  const [config, agents] = await Promise.all([loadConfig(), loadAgents()]);
  const agent = agents.find((a) => a.id === agentId);
  const provider = config.providers.find((p) => p.name === agent?.provider);
  if (!agent || !provider || !canBeSupervised(provider)) return null;
  if (!(on ?? supervisorOn(config, agent, provider, where))) return null;
  const judge = supervisorJudge(config, agents, agent, provider);
  if (!judge) return { state: 'failed', failed: 'unavailable' };
  const who = asJudge(judge.agent, judge.provider);
  if (wake) warmUp(who, judge.provider);
  return readiness(who, judge.provider);
}

/** What the loop writes as the result of a call the user refused. */
const REFUSED = 'Error: rejected by user';
/** How the answer to a call begins that the supervisor refused with nobody there. */
export const NOT_RUN = 'Not run: refused by the supervisor';

/** The conversation as the supervisor sees it: a turn's calls are added as they
 *  are made, because the session gets them later (ACP) or not at all (sub-agents). */
export class CallLog {
  private readonly entries: Entry[];
  private readonly byId = new Map<string, PastCall>();
  /** The call of the agent itself that is being made: a sub-agent's belong to it. */
  current: string | undefined;

  constructor(
    history: MessageRecord[],
    /** An external agent tells the same call again as its arguments arrive. */
    private readonly refines: boolean,
  ) {
    const answered = (is: (content: string) => boolean) =>
      new Set(history.flatMap((m) => (m.role === 'tool' && is(m.content) ? [m.toolCallId] : [])));
    const refused = answered((c) => c === REFUSED);
    const notRun = answered((c) => c.startsWith(`Error: ${NOT_RUN}`));
    this.entries = history.flatMap((m): Entry[] =>
      m.role === 'user'
        ? m.ownText === ''
          ? []
          : [{ user: m.ownText ?? m.content }]
        : (m.parts ?? []).flatMap((p) =>
            p.type === 'tool_use'
              ? [
                  {
                    name: p.name,
                    args: p.args,
                    ...(refused.has(p.id) ? { refused: true as const } : {}),
                    ...(notRun.has(p.id) ? { notRun: true as const } : {}),
                  },
                ]
              : [],
          ),
    );
  }

  user(text: string): void {
    this.entries.push({ user: text });
  }

  call(id: string, name: string, args: unknown): void {
    this.current = id;
    const known = this.refines ? this.byId.get(id) : undefined;
    if (known) Object.assign(known, { name, args });
    else this.byId.set(id, this.add({ name, args }));
  }

  subAgentCall(name: string, args: unknown): PastCall {
    return this.add({ name, args, subAgent: true });
  }

  /** The call the confirm gate is asked about, with the arguments it gives. */
  pending(id: string, name: string, args: unknown): PastCall {
    const known = this.byId.get(id);
    return known ? Object.assign(known, { name, args }) : this.add({ name, args });
  }

  before(call: PastCall): Entry[] {
    return this.entries.filter((e) => e !== call);
  }

  /** Whose mark an approval is: the call itself, or the one it is part of. */
  shownAs(id: string, call: PastCall): string {
    return call.subAgent || !this.byId.has(id) ? (this.current ?? id) : id;
  }

  private add(call: PastCall): PastCall {
    this.entries.push(call);
    return call;
  }
}

/** Judge a call, or null when the supervisor is off. The settings are read at
 *  every call, so a change made while the agent works counts at once. */
export async function review(p: {
  where?: Where;
  /** What the supervisor is told of the run. */
  run: RunInfo;
  /** The choice made for this conversation alone; unset, the settings decide. */
  on?: boolean;
  agent: AgentConfig;
  provider: ProviderConfig;
  log: CallLog;
  call: PastCall;
  workingDir: string;
  guardedDir?: string;
  /** Instructions for this run that are not the user's: shown, but no permission. */
  brief?: string;
  signal: AbortSignal;
  onStart?: () => void;
}): Promise<Ruling | null> {
  let ruling: Ruling;
  try {
    const [config, agents] = await Promise.all([loadConfig(), loadAgents()]);
    const agent = agents.find((a) => a.id === p.agent.id) ?? p.agent;
    if (!canBeSupervised(p.provider) || !(p.on ?? supervisorOn(config, agent, p.provider, p.where))) return null;
    const judge = supervisorJudge(config, agents, agent, p.provider);
    if (!judge) ruling = { decision: 'ask', reason: '', failed: 'unavailable' };
    else if (isExternal(p.provider) && isEmpty(p.call.args)) ruling = { decision: 'ask', reason: '', failed: 'no-args' };
    else {
      p.onStart?.();
      const who = asJudge(judge.agent, judge.provider);
      warmUp(who, judge.provider);
      ruling = await supervise({
        ...judge,
        transcript: p.log.before(p.call),
        call: p.call,
        workingDir: p.workingDir,
        run: await runText(p.run, p.workingDir, p.guardedDir),
        agentDir: await reachableAgentDir(agent.workingDir, p.workingDir, p.guardedDir),
        agentInstructions: [agent.systemPrompt, p.brief].filter(Boolean).join('\n\n'),
        userRules: [p.where === 'tasks' && TASK_RULES, config.supervisor?.rules].filter(Boolean).join('\n\n'),
        signal: p.signal,
      });
      const { failed, detail } = ruling;
      if (!p.signal.aborted) noteVerdict(who, judge.provider, failed === 'timeout' || failed === 'error' ? failed : undefined, detail);
    }
  } catch (err) {
    ruling = { decision: 'ask', reason: '', failed: 'error', detail: String(err) };
  }
  if (ruling.failed && !p.signal.aborted) {
    console.warn(`[supervisor] no verdict on ${p.call.name}: ${ruling.failed}${ruling.detail ? `: ${ruling.detail.slice(0, 500)}` : ''}`);
  }
  return ruling;
}

const isEmpty = (args: unknown): boolean =>
  !args || (typeof args === 'object' && Object.keys(args).length === 0);

/** The approvals of a turn, by the call they show on, until its result is saved. */
export class Approvals {
  private readonly byCall = new Map<string, SupervisedCall[]>();

  add(id: string, approval: SupervisedCall): void {
    this.byCall.set(id, [...(this.byCall.get(id) ?? []), approval]);
  }

  take(id: string): SupervisedCall[] | undefined {
    const approvals = this.byCall.get(id);
    this.byCall.delete(id);
    return approvals;
  }

  /** The record as it is saved: a call's result carries its approvals. */
  mark(msg: MessageRecord): MessageRecord {
    const supervised = msg.role === 'tool' && msg.toolCallId ? this.take(msg.toolCallId) : undefined;
    return supervised ? { ...msg, supervised } : msg;
  }
}
