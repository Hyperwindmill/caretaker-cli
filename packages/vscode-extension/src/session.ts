// Owns a single chat conversation: lazy session-on-disk creation,
// persisted history, abortable runs. The controller is dumb about
// preconditions (sidebar.ts checks workspace / agent existence before
// constructing one) and dumb about the wire format (callers translate
// callback fires into bridge messages).
//
// Dependencies are injectable so tests can swap in a fake harness +
// in-memory session store without touching CARETAKER_HOME.

import * as harness from '@hyperwindmill/caretaker-cli/harness';
import * as session from '@hyperwindmill/caretaker-cli/session';
import type { ConfirmDecision } from '@hyperwindmill/caretaker-cli/harness';
import type { MessageRecord, SessionMetaRecord } from '@hyperwindmill/caretaker-cli/session';
import type { AgentConfig, ProviderConfig } from '@hyperwindmill/caretaker-cli/types';
import type { CompactionEvent } from 'webview-ui/bridge';

/** Called by the controller when a tool that requires confirmation
 * (i.e. is in `agent.confirmTools`) is about to be invoked. The
 * caller resolves with the user's decision. Returning `'always'`
 * tells the controller to skip future asks for the same tool name
 * within this controller's lifetime — same semantics as the TUI. */
export type AskConfirm = (id: string, toolName: string, args: unknown) => Promise<ConfirmDecision>;

/** How full the context is, with when it is compacted. */
export type MeteredUsage = session.ContextUsage & { compaction?: harness.CompactionStatus };

export async function metered(
  usage: session.ContextUsage | null,
  agent: AgentConfig,
  provider: ProviderConfig | null,
): Promise<MeteredUsage | null> {
  if (!usage) return null;
  const status = await harness.compactionStatus(agent, provider, usage.contextWindow);
  return { ...usage, compaction: status.mode === 'agent' ? status : { ...status, now: true } };
}

export interface ChatCallbacks {
  onModel?: (model: string) => void;
  onChunk: (text: string) => void;
  onThinking: (text: string) => void;
  onToolDraft?: harness.RunCallbacks['onToolDraft'];
  onToolCall: (id: string, name: string, args: unknown) => void;
  onToolResult: (id: string, content: string) => void;
  askConfirm: AskConfirm;
  onError: (message: string) => void;
  onDone: () => void;
  /** How full the context is now. */
  onContext?: (usage: MeteredUsage | null) => void;
  /** The conversation is being compacted, or was. */
  onCompaction?: (event: CompactionEvent) => void;
  onSessionCreated?: (sessionId: string) => void;
  /** Queued messages went to the model, merged into one user turn. */
  onQueueSent?: (ids: string[]) => void;
  /** Queued messages that will not be sent: the turn failed. */
  onQueueReturned?: (ids: string[]) => void;
}

/** `compact`: no message, only the compaction. Always alone. */
type TurnInput = harness.ChatInput & { compact?: { focus?: string } };

const idsOf = (batch: harness.ChatInput[]): string[] => batch.flatMap((i) => i.id ?? []);

export interface ChatDeps {
  run: typeof harness.run;
  createSession: typeof session.createSession;
  appendMessage: typeof session.appendMessage;
  userMessage: typeof session.userMessage;
  saveAttachment: typeof session.saveAttachment;
  readSession: typeof session.readSession;
}

export const productionDeps: ChatDeps = {
  run: harness.run,
  createSession: session.createSession,
  appendMessage: session.appendMessage,
  userMessage: session.userMessage,
  saveAttachment: session.saveAttachment,
  readSession: session.readSession,
};

/** Attachment as it arrives from the webview composer (base64-encoded). */
export interface RawAttachment {
  name: string;
  mime: string;
  base64: string;
}

export interface ChatSessionOptions {
  agent: AgentConfig;
  provider: ProviderConfig;
  tools: harness.Tool[];
  workingDir: string;
  /** Optional existing session id. If not provided, a new session is created on first start. */
  sessionId?: string;
  /** The reasoning level chosen for a conversation that does not exist yet. */
  newReasoning?: () => string | undefined;
  /** Override for tests; defaults to the real caretaker-cli implementations. */
  deps?: ChatDeps;
}

export class ChatSessionController {
  private metaRecord: SessionMetaRecord | null = null;
  private history: MessageRecord[] = [];
  private inflight: AbortController | null = null;
  /** Confirm-gate state: native/claude-code agents prompt only for
   * `agent.confirmTools` names; ACP agents prompt on every permission
   * request the agent raises. "always" is remembered in-session only —
   * the persisted `agent.confirmTools` is never changed from here. */
  private readonly confirmGate: harness.ConfirmGateState;
  /** Optional existing session id to load messages from. */
  private readonly sessionId?: string;
  private readonly queue: harness.MessageQueue;

  constructor(private readonly opts: ChatSessionOptions) {
    this.confirmGate = new harness.ConfirmGateState(opts.provider.type, opts.agent.confirmTools);
    this.sessionId = opts.sessionId;
    this.queue = new harness.MessageQueue(opts.provider);
  }

  get isRunning(): boolean {
    return this.inflight !== null;
  }

  async getContextUsage(): Promise<MeteredUsage | null> {
    const { agent, provider } = this.opts;
    return metered(await session.computeContextUsage(this.history, agent.model, provider), agent, provider);
  }

  /** Run a turn. While one is running, a message with a `queueId` waits for
   * it: it joins the run at its next step, or starts another as soon as it ends. */
  async start(prompt: string, cb: ChatCallbacks, attachments?: RawAttachment[], queueId?: string): Promise<void> {
    const input: harness.ChatInput = { id: queueId, text: prompt, attachments };
    if (this.inflight) {
      if (queueId) this.queue.add(input);
      else cb.onError('A turn is already in progress.');
      return;
    }

    await this.runFrom(input, cb);
  }

  /** Compact a saved conversation, because the user asks for it. Never while a turn runs. */
  async compact(focus: string | undefined, cb: ChatCallbacks): Promise<void> {
    if (this.inflight || !(this.metaRecord || this.sessionId)) return;
    await this.runFrom({ text: '', compact: { focus } }, cb);
  }

  private async runFrom(input: TurnInput, cb: ChatCallbacks): Promise<void> {
    let batch: TurnInput[] = [input];
    let ac = new AbortController();
    try {
      while (batch.length > 0) {
        ac = new AbortController();
        this.inflight = ac;
        try {
          await this.runTurn(batch, ac.signal, cb);
        } catch (err) {
          // What was queued after a Stop is still to be sent.
          if (!ac.signal.aborted || this.queue.size === 0) throw err;
        }
        batch = this.queue.take(false);
      }
      cb.onDone();
    } catch (err) {
      // A provider's stream cut by Stop ends in an error: it is what the user asked for.
      if (ac.signal.aborted) cb.onDone();
      else cb.onError(err instanceof Error ? err.message : String(err));
      // A batch that did reach the model is no longer in the view's queue.
      const returned = idsOf([...batch, ...this.queue.drain()]);
      if (returned.length > 0) cb.onQueueReturned?.(returned);
    } finally {
      this.inflight = null;
    }
  }

  private async runTurn(batch: TurnInput[], signal: AbortSignal, cb: ChatCallbacks): Promise<void> {
    const deps = this.opts.deps ?? productionDeps;
    if (!this.metaRecord) {
      if (this.sessionId) {
        // Load existing session
        const sessionData = await deps.readSession(this.opts.agent.id, this.sessionId);
        this.metaRecord = sessionData.meta;
        this.history = sessionData.messages;
      } else {
        // Create new session
        const prompt = batch[0].text;
        const title = prompt.length > 50 ? `${prompt.slice(0, 50)}…` : prompt;
        this.metaRecord = await deps.createSession({
          agentId: this.opts.agent.id,
          title,
          workingDir: this.opts.workingDir,
          reasoning: this.opts.newReasoning?.(),
        });
        cb.onSessionCreated?.(this.metaRecord.id);
        this.history = [];
      }
    } else {
      // The level may have been changed since, here or by the agent itself.
      this.metaRecord = (await deps.readSession(this.metaRecord.agentId, this.metaRecord.id)).meta;
    }

    // At this point metaRecord is guaranteed to be set
    const meta = this.metaRecord!;

    const prepare = (inputs: harness.ChatInput[]) =>
      harness.chatInputRecord(
        inputs,
        this.opts.agent,
        this.opts.provider,
        (data, ext) => deps.saveAttachment(meta.id, data, ext),
        deps.userMessage,
      );
    const userMsg = await prepare(batch);
    const sent = idsOf(batch);
    if (sent.length > 0) cb.onQueueSent?.(sent);
    const { compact } = batch[0];
    const priorHistory = [...this.history];
    if (!compact) {
      await deps.appendMessage(meta, userMsg);
      this.history.push(userMsg);
    }

    await deps.run(
      {
        agent: this.opts.agent,
        provider: this.opts.provider,
        tools: this.opts.tools,
        prompt: userMsg.expanded ?? userMsg.content,
        typedPrompt: userMsg.content,
        history: priorHistory,
        signal,
        workingDir: this.opts.workingDir,
        sessionId: meta.id,
        promptAttachments: userMsg.attachments,
        reasoning: meta.reasoning,
        compact,
        takeQueued: harness.queuedTaker(this.queue, prepare, (b) => cb.onQueueSent?.(idsOf(b))),
      },
      {
        onModel: cb.onModel,
        onContext: ({ used, size }) =>
          void metered(session.contextUsage(used, size || null), this.opts.agent, this.opts.provider).then(cb.onContext),
        onCompaction: cb.onCompaction,
        onChunk: cb.onChunk,
        onThinking: cb.onThinking,
        onToolDraft: cb.onToolDraft,
        onToolCall: cb.onToolCall,
        onToolResult: cb.onToolResult,
        confirmTool: async (id, name, args, subAgents) => {
          if (!this.confirmGate.needsAsk(name, subAgents)) return 'once';
          const decision = await cb.askConfirm(id, name, args);
          this.confirmGate.remember(name, decision);
          return decision;
        },
        onMessage: async (msg) => {
          await deps.appendMessage(meta, msg);
          this.history.push(msg);
          if (msg.compaction) cb.onCompaction?.({ state: 'done', info: msg.compaction, note: msg.content });
          if (msg.usage || msg.compaction) void this.getContextUsage().then(cb.onContext);
        },
      },
    );
  }

  /** Take a queued message back. False when it has already been sent. */
  unqueue(id: string): boolean {
    return this.queue.remove(id);
  }

  /** Stop the run. Returns the ids of the queued messages, which are not sent. */
  abort(): string[] {
    const returned = idsOf(this.queue.drain());
    this.inflight?.abort();
    return returned;
  }
}
