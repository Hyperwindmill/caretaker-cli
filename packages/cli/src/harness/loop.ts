// Agent loop, ported from caretaker server's src/runner/openai_style.ts.
// Stripped of: DB persistence layer (replaced by a callback-based hand-off
// to the session store), MCP dispatch (in-process tools instead), permission
// gate, plugin skills, context files, harness prelude, self-introspection
// tool, image-attachment tool results.
//
// Now supports multi-turn replay: pass `opts.history` (prior persisted
// MessageRecords from the session store) and the loop will reconstruct the
// chat-completions message array via mapMessagesToChat. The new user prompt
// is appended after the replayed history. The caller is responsible for
// persisting the user prompt before calling run(); the loop emits assistant
// and tool messages via `cb.onMessage` as they are produced.

import { reachableAgentDir } from './agent_dir.js';
import { randomUUID } from 'node:crypto';
import type { AgentConfig, ProviderConfig } from '../types.js';
import { assistantMessage, toolMessage, userMessage, saveAttachment } from '../session/store.js';
import type { AssistantPart, MessageRecord, ReportedContext, ToolAttachmentRecord } from '../session/types.js';
import { LOOP_ARG_CHARS, LOOP_CALLS, ModelLoop, RepeatedCalls, RepetitionDetector } from './repetition.js';
import { readStream, type AssistantUsage, type ChatMessage } from './provider.js';
import { apiUrl, wireFor, type WireRequest } from './wire.js';
import { refusesLevel, usableLevel } from './api_reasoning.js';
import { reasoningChanged } from './reasoning.js';
import { contextWindow } from './context_window.js';
import {
  clearFailures,
  compactedView,
  compactionRecord,
  compactionSetting,
  compactionThreshold,
  contextTokens,
  countFailure,
  foldToText,
  gaveUp,
  isTooLong,
  MIN_TOKENS,
  noteRequest,
  planCompaction,
  textTokens,
  withoutOldResults,
} from './compaction.js';
import { readConversationTool } from './read_conversation.js';
import { loadConfig } from '../store/json.js';
import { mapMessagesToChat } from './history.js';
import { retryDelay, sleep } from './retry.js';
import {
  type ConfirmGate,
  type ConfirmDecision as ToolConfirmDecision,
  type Tool,
  type ToolContext,
  toOpenAiTool,
} from './tools/index.js';
import { withHarnessPrelude, VOICE_CONVERSATION_PRELUDE } from './prelude.js';
import { buildMemoriesBlock } from './memory_recall.js';
import { formatRuntimeInfoBlock } from './runtime_info.js';
import { loadContextFiles, formatContextBlock, resolveFileReferences } from './context_files.js';

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;
let fetchImpl: FetchLike = globalThis.fetch.bind(globalThis);
/** Testing hook — override the fetch used by the runner. */
export function __setFetch(f: FetchLike): void {
  fetchImpl = f;
}
export function __resetFetch(): void {
  fetchImpl = globalThis.fetch.bind(globalThis);
}

export type ConfirmDecision = ToolConfirmDecision;

/** A tool call being written: how long its arguments are so far, how they
 *  start and how they end. */
export interface ToolDraft {
  /** Its place among the calls of the answer. */
  index: number;
  name: string;
  chars: number;
  start: string;
  end: string;
}

/** The conversation is being compacted. Done = the record comes through `onMessage`. */
export type CompactionState =
  | { state: 'started' }
  /** `stopped`: it failed too many times and is no longer tried in this conversation. */
  | { state: 'failed'; error: string; stopped: boolean }
  /** Asked for by the user, and too short to be worth it. */
  | { state: 'nothing' };

export interface RunCallbacks {
  onCompaction?: (state: CompactionState) => void;
  /** Streamed assistant text fragments as they arrive. */
  onChunk?: (chunk: string) => void;
  /** The model that answers from here on, before its first text and whenever it
   *  changes. Not called when an external agent does not say it. */
  onModel?: (model: string) => void;
  /** Streamed model "thinking" / reasoning fragments (provider-dependent). */
  onThinking?: (text: string) => void;
  /** Fired once per tool invocation, after arguments are fully decoded, before execution. */
  /**
   * May fire again with the same `id` when an external runner (ACP) learns the
   * call's input after announcing it: consumers upsert by id, or keep the first.
   */
  onToolCall?: (id: string, name: string, args: unknown) => void;
  /** The model is writing a call: at its first piece, then a few times a second
   *  while the arguments grow. Every draft ends in an `onToolCall`, in the order
   *  of `index`, unless the run stops. */
  onToolDraft?: (draft: ToolDraft) => void;
  /**
   * Optional gate. When provided, the loop awaits the decision before
   * executing each tool call. `"once"` and `"always"` both proceed (the
   * caller is responsible for remembering "always" across subsequent
   * calls); `"reject"` skips execution and the tool result is the string
   * `Error: rejected by user`. The caller decides which tools to gate —
   * this hook does not consult agent.confirmTools itself.
   */
  confirmTool?: ConfirmGate;
  /** Fired with the textual result of the tool. */
  onToolResult?: (id: string, content: string) => void;
  /** Per-turn usage breakdown from the provider. */
  onUsage?: (usage: AssistantUsage) => void;
  /** How full an ACP agent says its context is, whenever it says it. */
  onContext?: (context: ReportedContext) => void;
  /**
   * Emitted for each persistable MessageRecord produced by the loop:
   * one assistant message per turn (with parts + usage), plus one tool
   * message per dispatched tool call. The new user message is the caller's
   * responsibility — it provided the prompt and should persist it before
   * calling run().
   */
  onMessage?: (msg: MessageRecord) => void | Promise<void>;
}

export interface RunOptions {
  /** How much the model reasons (reasoning.ts): '' = as it does on its own, absent
   *  = the agent's default. One the model does not have is not sent. */
  reasoning?: string;
  agent: AgentConfig;
  provider: ProviderConfig;
  tools: Tool[];
  prompt: string;
  /** Only compact `history`, now: `prompt` is not sent. `focus`: what the user
   *  asks to keep in particular. Native providers only. */
  compact?: { focus?: string };
  /** What the user typed, when `prompt` is the command or skill it expanded to.
   *  Memory recall matches on this, not on the text of the skill. */
  typedPrompt?: string;
  /** Prior persisted messages (excluding the new user prompt). */
  history?: MessageRecord[];
  signal?: AbortSignal;
  /** Working directory passed to fs/bash tools via ToolContext. Defaults to process.cwd(). */
  workingDir?: string;
  /** The agent's own folder, when `agent.workingDir` was replaced by the run's
   *  directory. Defaults to `agent.workingDir`. */
  agentDir?: string;
  /** A directory the run must leave alone: an agent's folder that overlaps it is
   *  not reachable (see `agent_dir.ts`). */
  guardedDir?: string;
  /** Frame counter for `invoke_agent` chains. The top-level user-driven
   *  run leaves this undefined (treated as 0). Each dispatched child
   *  passes parent depth + 1. */
  dispatchDepth?: number;
  /** Restrictions the sub-agents dispatched by this run inherit. */
  subAgents?: import('./tools/types.js').SubAgentLimits;
  /** The session ID of the current conversation run. */
  sessionId?: string;
  /** Attachments staged with the user's prompt. */
  promptAttachments?: ToolAttachmentRecord[];
  /** claude-code runner extras (ignored by the native loop): permission
   *  mode override, tool allow/deny rules, extra per-run MCP servers. */
  claudeCode?: import('./claude_code_runner.js').ClaudeCodeRunExtras;
  /** acp runner extras (ignored by the native loop): permission policy mode,
   *  extra per-run MCP servers, docker confinement. */
  acp?: import('./acp_policy.js').AcpRunExtras;
  /** Native-loop only: run `bash` commands inside this docker container. */
  dockerContainer?: string;
  /** With `dockerContainer`, when it is made at the first command. */
  containerSetup?: import('./tools/types.js').ContainerSetup;
  /** A task's run: its project says where the shell runs, not the agent's `chatDocker`. */
  taskShell?: boolean;
  /** What the plugins the user turned on add to the system prompt of this turn. */
  pluginInstructions?: string;
  /** The turn came from voice conversation mode; append the spoken-reply
   *  block to the system prompt so the agent writes speakable prose. */
  voiceConversation?: boolean;
  /** The messages the user queued while the run was going, merged into one user
   *  record, or null. Called at each step where the model can still be told
   *  something; the runner emits the record through `onMessage` at its place in
   *  the conversation. The claude-code runner does not call it. */
  takeQueued?: () => Promise<MessageRecord | null>;
  /** Skip the per-turn <memories> recall block. Set by the memory sweep's
   *  own summarize runs: injecting recalled memories into the call that
   *  extracts memories would pollute its carefully-shaped prompt. */
  skipMemoryRecall?: boolean;
  /** Explicit project scope for the recall block. Set by autonomous task
   *  runs, whose workingDir is a worktree (or managed repo dir) that never
   *  prefix-matches the project's workingDir — the task record already
   *  knows the project. Host-side, never the model's choice. */
  memoryProjectId?: string;
}

export interface RunResult {
  /** Concatenated assistant text across all turns. */
  text: string;
  /** Number of tool calls executed (across all turns). */
  toolCalls: number;
  /** Cumulative usage across turns (sum of per-turn `usage` chunks). */
  usage: AssistantUsage;
  /** Reason the loop terminated: "done", "max_turns", or "aborted". */
  stop: 'done' | 'max_turns' | 'aborted';
}

/** An agent whose commands belong in Docker never has them run on the host
 *  because the surface it was started from makes no container. */
function requireContainer({ agent, provider, tools, dockerContainer, taskShell }: RunOptions): void {
  if (!agent.chatDocker?.enabled || dockerContainer || taskShell) return;
  const external = provider.type === 'claude-code' || provider.type === 'acp';
  if (!external && !tools.some((t) => t.name === 'bash')) return;
  throw new Error(
    external
      ? `Agent "${agent.name}" has "Chats in Docker" on, which does not work yet with a ${provider.type} provider. Turn it off in the agent's settings to use it.`
      : `Agent "${agent.name}" has "Chats in Docker" on, which works only in the chats of the web GUI and the desktop app. Nothing was run on this computer.`,
  );
}

export async function run(options: RunOptions, cb: RunCallbacks = {}): Promise<RunResult> {
  const opts = { ...options, reasoning: options.reasoning ?? options.agent.reasoning };
  requireContainer(opts);
  if (opts.provider.type === 'claude-code') {
    // Single dispatch point: claude-code providers get the whole loop
    // replaced by the Claude Code CLI (see claude_code_runner.ts).
    const { runClaudeCode } = await import('./claude_code_runner.js');
    return runClaudeCode(opts, cb);
  }
  if (opts.provider.type === 'acp') {
    // Same single-dispatch pattern: ACP providers get the whole loop replaced
    // by an external ACP agent (see acp_runner.ts).
    const { runAcp } = await import('./acp_runner.js');
    return runAcp(opts, cb);
  }
  const { agent, provider, prompt } = opts;
  const wire = wireFor(provider.type);
  const endpoint = apiUrl(provider.endpoint, wire.path);
  // 0 → unlimited; >0 → that cap; anything else (negative / NaN) → 30 fallback.
  const maxTurns = agent.maxTurns === 0 ? Infinity : agent.maxTurns > 0 ? agent.maxTurns : 30;

  /** The conversation as it is saved; `chat` is what the model is sent of it. */
  const records: MessageRecord[] = [...(opts.history ?? [])];
  let openAiTools = opts.tools.map(toOpenAiTool);
  const toolByName = new Map(opts.tools.map((t) => [t.name, t]));
  /** A compacted conversation can be read as it was. The tools change only here,
   *  where what the server has cached is lost anyway. */
  const offerOriginal = () => {
    const tool = readConversationTool(records);
    if (toolByName.has(tool.name) || !records.some((m) => m.compaction)) return;
    toolByName.set(tool.name, tool);
    openAiTools = [...openAiTools, toOpenAiTool(tool)];
  };
  offerOriginal();
  // Tool execution context: signal defaults to a never-aborting one so tools
  // that always check `ctx.signal.aborted` work even when the caller passed
  // no signal.
  const workingDir = opts.workingDir ?? process.cwd();
  const ownDir = opts.agentDir ?? agent.workingDir;
  const toolCtx: ToolContext = {
    signal: opts.signal ?? new AbortController().signal,
    workingDir,
    agentDir: await reachableAgentDir(ownDir, workingDir, opts.guardedDir),
    guardedDir: opts.guardedDir,
    readPaths: new Set(),
    activePlugins: agent.plugins ?? [],
    callerAgent: agent,
    reasoning: opts.reasoning,
    dispatchDepth: opts.dispatchDepth ?? 0,
    subAgents: opts.subAgents,
    confirmTool: cb.confirmTool,
    sessionId: opts.sessionId,
    dockerContainer: opts.dockerContainer,
    containerSetup: opts.containerSetup,
    taskShell: opts.taskShell,
  };

  // System prompt assembly, applied unconditionally (the prelude and
  // context-files block are harness-level concerns, not tied to which tools
  // the agent has active right now):
  //   1. Resolve @<file> refs in the agent's prompt, from the agent's own folder
  //   2. Prepend AGENTS.md / CLAUDE.md / GEMINI.md walk-up + globals
  //   3. Prepend the harness prelude
  let effectiveSystemPrompt = await resolveFileReferences(
    agent.systemPrompt ?? '',
    ownDir || toolCtx.workingDir,
  );
  const ctxEntries = await loadContextFiles(toolCtx.workingDir);
  const ctxBlock = formatContextBlock(ctxEntries);
  const withCtx = ctxBlock
    ? `${ctxBlock}\n\n${effectiveSystemPrompt}`.trim()
    : effectiveSystemPrompt;
  effectiveSystemPrompt = withHarnessPrelude(withCtx);

  // Per-run identity block — static facts (name, model, provider,
  // working_dir) the agent should know without spending a tool call.
  // Live token usage / context-window % stays in `get_agent_context`.
  const runtimeBlock = formatRuntimeInfoBlock({
    agentName: agent.name,
    model: agent.model,
    provider: agent.provider,
    workingDir: toolCtx.workingDir,
    agentDir: toolCtx.agentDir,
    shell: toolByName.has('bash') ? opts.containerSetup?.note : undefined,
  });
  effectiveSystemPrompt = `${effectiveSystemPrompt}\n\n${runtimeBlock}`.trim();
  // What follows can change at every user turn.
  const stableSystem = effectiveSystemPrompt;
  const conversationId = opts.sessionId ?? randomUUID();

  // Memory recall (read path): per-turn <memories> block — titles matched
  // host-side against the user prompt, zero model calls. '' when memory is
  // unconfigured or nothing matches.
  if (!opts.skipMemoryRecall) {
    const memoriesBlock = await buildMemoriesBlock(opts.typedPrompt ?? prompt, toolCtx.workingDir, opts.memoryProjectId);
    if (memoriesBlock) {
      effectiveSystemPrompt = `${effectiveSystemPrompt}\n\n${memoriesBlock}`.trim();
    }
  }

  if (opts.pluginInstructions) {
    effectiveSystemPrompt = `${effectiveSystemPrompt}\n\n${opts.pluginInstructions}`.trim();
  }

  // Voice-conversation block is appended last (strongest recency) and only
  // on voice turns — the same session mixes typed and spoken turns.
  if (opts.voiceConversation) {
    effectiveSystemPrompt = `${effectiveSystemPrompt}\n\n${VOICE_CONVERSATION_PRELUDE}`.trim();
  }

  // Plugin skills are no longer injected here. Agents with active plugins
  // get the `list_skills` / `read_skill` tools (added by resolveAgentTools
  // at the call site) and pull the SKILL.md content on demand.

  if (!opts.compact) {
    records.push(
      userMessage(opts.typedPrompt ?? prompt, {
        ...(opts.typedPrompt !== undefined ? { expanded: prompt } : {}),
        ...(opts.promptAttachments?.length ? { attachments: opts.promptAttachments } : {}),
      }),
    );
  }
  const chatOf = (messages: MessageRecord[]): ChatMessage[] => [
    ...(effectiveSystemPrompt ? [{ role: 'system' as const, content: effectiveSystemPrompt }] : []),
    ...mapMessagesToChat(messages, opts.sessionId),
  ];
  let chat = chatOf(compactedView(records));

  let fullText = '';
  let totalToolCalls = 0;
  const cumulative: AssistantUsage = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
  };
  // Shared object — the loop mutates `lastTurn` and `cumulative` in place
  // each turn, and `get_agent_context` reads from this same reference at
  // tool execution time so it always sees the latest values.
  const liveUsage: NonNullable<ToolContext['liveUsage']> = {
    lastTurn: undefined,
    cumulative,
    contextWindow: () => contextWindow(provider, agent.model),
  };
  toolCtx.liveUsage = liveUsage;

  const safeEmit = async (msg: MessageRecord): Promise<void> => {
    records.push(msg);
    try {
      await cb.onMessage?.(msg);
    } catch (err) {
      // Persistence is best-effort within a turn. The model has already
      // produced output and tools have already run; aborting now would
      // diverge model state from on-disk state worse than logging and
      // continuing.
      console.error('[loop] onMessage handler threw:', err);
    }
  };

  const deliverQueued = async (): Promise<boolean> => {
    if (opts.signal?.aborted) return false;
    const queued = await opts.takeQueued?.();
    if (!queued) return false;
    await safeEmit(queued);
    chat.push(...mapMessagesToChat([queued], opts.sessionId));
    return true;
  };

  const usedCallIds = new Set(
    chat.flatMap((m) => (m.role === 'assistant' ? (m.tool_calls ?? []) : [])).map((tc) => tc.id),
  );

  let reasoning = await usableLevel(agent, provider, opts.reasoning);

  const requestOf = (messages: ChatMessage[], withTools = openAiTools): WireRequest => ({
    messages,
    tools: withTools,
    model: agent.model,
    stableSystem,
    conversationId,
    reasoning,
  });
  /** The answer of the server, still to be read; null when the run was stopped. */
  const send = async (request: WireRequest): Promise<Response | null> => {
    const post = (body: unknown) =>
      fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...wire.headers(provider) },
        body: JSON.stringify(body),
        signal: opts.signal,
      });
    const errorText = async (r: Response) => (await r.text().catch(() => '')).slice(0, 8192);

    let body = wire.body(request, provider);
    let response = await post(body);
    for (let retries = 0; !response.ok; response = await post(body)) {
      const errText = await errorText(response);
      // First: a wire may take it for a complaint about another field.
      if (reasoning && refusesLevel(response.status, errText, provider, agent.model, reasoning)) {
        request.reasoning = reasoning = '';
        reasoningChanged(agent.id);
        body = wire.body(request, provider);
        continue;
      }
      const other = wire.retryBody?.(response.status, errText, request, provider);
      if (other) {
        body = other;
        continue;
      }
      const wait = retryDelay(response, errText, retries);
      if (wait === null) {
        throw new Refusal(`provider ${provider.name} returned ${response.status}: ${errText}`, isTooLong(response.status, errText));
      }
      retries++;
      await sleep(wait, opts.signal);
      if (opts.signal?.aborted) return null;
    }
    return response;
  };

  const addUsage = (u: AssistantUsage) => {
    cumulative.input += u.input;
    cumulative.output += u.output;
    cumulative.cacheRead = (cumulative.cacheRead ?? 0) + (u.cacheRead ?? 0);
    cumulative.cacheWrite = (cumulative.cacheWrite ?? 0) + (u.cacheWrite ?? 0);
    cumulative.reasoning = (cumulative.reasoning ?? 0) + (u.reasoning ?? 0);
  };

  /** The note that takes the place of the older part. '' when the run was stopped. */
  const writeNote = async (messages: ChatMessage[]): Promise<string> => {
    const ask = async (request: WireRequest): Promise<{ text: string; whole: boolean }> => {
      const response = await send(request);
      if (!response) return { text: '', whole: false };
      let text = '';
      let whole = false;
      let calls = false;
      const loop = new RepetitionDetector();
      await readStream(
        response,
        (evt) => {
          if ((evt.kind === 'content' || evt.kind === 'thinking') && loop.push(evt.text)) throw new ModelLoop('error.loopText');
          if (evt.kind === 'content') text += evt.text;
          else if (evt.kind === 'tool_call_delta') calls = true;
          else if (evt.kind === 'usage') addUsage(evt.usage);
          else if (evt.kind === 'error') throw new Error(`provider ${provider.name}: ${evt.message}`);
          else if (evt.kind === 'finish') whole = !CUT_OFF.has(evt.reason) && evt.reason !== 'content_filter';
          else if (evt.kind === 'done') whole ||= !text;
        },
        wire.parser(request),
        wire.thinkTags,
      );
      return { text: text.trim(), whole: whole && !calls };
    };
    const instructions = noteRequest(opts.compact?.focus);
    // The same request as the last one with something after it: what the server
    // has cached of the conversation is read, not paid again.
    const first = await ask(requestOf(withInstructions(messages, instructions)));
    if (opts.signal?.aborted) return '';
    if (first.whole && first.text) return first.text;
    // It went on with the work instead. As a text to read, it has nothing to go on with.
    const second = await ask(
      requestOf(
        [
          { role: 'system', content: 'You write the handover note of a conversation between a user and an agent: you.' },
          { role: 'user', content: `${foldToText(messages)}\n\n${instructions}` },
        ],
        [],
      ),
    );
    if (opts.signal?.aborted) return '';
    if (!second.whole || !second.text) throw new Error('the model did not write the note');
    return second.text;
  };

  const fixedTokens = textTokens(effectiveSystemPrompt + JSON.stringify(openAiTools));
  let noteFailed = false;
  /** Compacts the conversation when it is time. True if it did. */
  const makeRoom = async (why: 'size' | 'user' | 'refused'): Promise<boolean> => {
    const used = contextTokens(records, fixedTokens);
    if (why === 'size' && used < MIN_TOKENS) return false;
    const config = await loadConfig().catch(() => null);
    const { setting } = compactionSetting(config, agent);
    if (setting.mode === 'off' && why !== 'user') return false;
    const window = await contextWindow(provider, agent.model);
    const input = { records, fixed: fixedTokens, window, why, threshold: compactionThreshold(setting, window) };
    const lightOnly = why === 'size' && (noteFailed || gaveUp(conversationId));
    let plan = planCompaction({ ...input, lightOnly });
    if (!plan) {
      if (why === 'user') cb.onCompaction?.({ state: 'nothing' });
      return false;
    }
    let text = '';
    if (plan.kind === 'summary') {
      cb.onCompaction?.({ state: 'started' });
      try {
        // Too long already for one more request: without the old results.
        const tight = why === 'refused' || (!!window && used > window * 0.85);
        text = await writeNote(tight ? chatOf(withoutOldResults(records, plan)) : chat);
        if (opts.signal?.aborted) return false;
        clearFailures(conversationId);
      } catch (err) {
        if (opts.signal?.aborted) return false;
        noteFailed = true;
        const error = err instanceof Error ? err.message : String(err);
        console.warn(`[loop] compaction failed: ${error}`);
        cb.onCompaction?.({ state: 'failed', error, stopped: why !== 'user' && countFailure(conversationId) });
        plan = why === 'user' ? null : planCompaction({ ...input, lightOnly: true });
        if (!plan) return false;
      }
    }
    const made = compactionRecord(plan, records, text);
    await safeEmit(made);
    chat = chatOf(compactedView(records));
    offerOriginal();
    // The model no longer has what it had read.
    toolCtx.readPaths?.clear();
    liveUsage.lastTurn = { input: made.compaction!.after, output: 0 };
    return true;
  };

  const aborted = (): RunResult => ({ text: fullText, toolCalls: totalToolCalls, usage: cumulative, stop: 'aborted' });
  if (opts.compact) {
    await makeRoom('user');
    return opts.signal?.aborted ? aborted() : { ...aborted(), stop: 'done' };
  }

  const repeatedCalls = new RepeatedCalls();
  cb.onModel?.(agent.model);
  for (let turn = 0; turn < maxTurns; turn++) {
    // With the results of the tools the previous turn called.
    if (turn > 0) await deliverQueued();
    if (!opts.signal?.aborted) await makeRoom('size');
    if (opts.signal?.aborted) return aborted();

    let request = requestOf(chat);
    let response: Response | null;
    try {
      response = await send(request);
    } catch (err) {
      // The window was smaller than we knew, or not known at all.
      if (!(err instanceof Refusal && err.tooLong) || !(await makeRoom('refused'))) {
        if (opts.signal?.aborted) return aborted();
        throw err;
      }
      request = requestOf(chat);
      response = await send(request);
    }
    if (!response) return aborted();

    let assistantText = '';
    const assistantParts: AssistantPart[] = [];
    let turnUsage: AssistantUsage | undefined;
    let replay: unknown[] | undefined;
    let reasoningDetails: unknown[] | undefined;
    let ended = false;
    let finishReason = '';
    const pending = new Map<number, { id: string; name: string; args: string; extra?: unknown }>();
    const draftedAt = new Map<number, number>();
    const textLoop = new RepetitionDetector();
    const thinkingLoop = new RepetitionDetector();
    const argLoops = new Map<number, RepetitionDetector>();

    // Merge consecutive same-kind streamed deltas into a single part. This
    // keeps the persisted shape compact and round-trips cleanly through
    // mapMessagesToChat.
    const pushTextPart = (text: string) => {
      if (text.length === 0) return;
      const last = assistantParts[assistantParts.length - 1];
      if (last && last.type === 'text') last.text += text;
      else assistantParts.push({ type: 'text', text });
    };
    const pushThinkingPart = (text: string) => {
      if (text.length === 0) return;
      const last = assistantParts[assistantParts.length - 1];
      if (last && last.type === 'thinking') last.text += text;
      else assistantParts.push({ type: 'thinking', text });
    };

    const reading = readStream(response, (evt) => {
      switch (evt.kind) {
        case 'content':
          assistantText += evt.text;
          fullText += evt.text;
          cb.onChunk?.(evt.text);
          pushTextPart(evt.text);
          if (textLoop.push(evt.text)) throw new ModelLoop('error.loopText');
          break;
        case 'thinking':
          cb.onThinking?.(evt.text);
          pushThinkingPart(evt.text);
          if (thinkingLoop.push(evt.text)) throw new ModelLoop('error.loopReasoning');
          break;
        case 'tool_call_delta': {
          const rec = pending.get(evt.index) ?? { id: '', name: '', args: '' };
          if (evt.id) rec.id = evt.id;
          if (evt.name) {
            rec.name = evt.name;
          }
          if (evt.argumentsDelta) rec.args += evt.argumentsDelta;
          if (rec.name && Date.now() - (draftedAt.get(evt.index) ?? 0) >= DRAFT_EVERY_MS) {
            draftedAt.set(evt.index, Date.now());
            cb.onToolDraft?.({
              index: evt.index,
              name: rec.name,
              chars: rec.args.length,
              start: rec.args.slice(0, 200),
              end: rec.args.slice(200).slice(-400),
            });
          }
          if (evt.extra) rec.extra = evt.extra;
          pending.set(evt.index, rec);
          if (evt.argumentsDelta) {
            const loop = argLoops.get(evt.index) ?? new RepetitionDetector(LOOP_ARG_CHARS);
            argLoops.set(evt.index, loop);
            if (loop.push(evt.argumentsDelta)) throw new ModelLoop('error.loopArguments', { tool: rec.name });
          }
          break;
        }
        case 'usage':
          turnUsage = evt.usage;
          liveUsage.lastTurn = evt.usage;
          cb.onUsage?.(evt.usage);
          addUsage(evt.usage);
          break;
        case 'replay':
          replay = evt.content;
          break;
        case 'reasoning_details':
          reasoningDetails = evt.details;
          break;
        case 'error':
          throw new Error(`provider ${provider.name}: ${evt.message}`);
        case 'finish':
          finishReason = evt.reason;
          ended = true;
          break;
        case 'done':
          ended = true;
          break;
      }
    }, wire.parser(request), wire.thinkTags);
    try {
      await reading;
    } catch (err) {
      if (err instanceof ModelLoop && !opts.signal?.aborted) {
        // Kept without the loop, which the model would read again and go on with.
        const last = assistantParts[assistantParts.length - 1];
        if (err.by.code !== 'error.loopArguments' && last && last.type !== 'tool_use') {
          last.text = last.text.slice(0, -(err.by.code === 'error.loopText' ? textLoop : thinkingLoop).tail);
          if (!last.text) assistantParts.pop();
        }
        pushTextPart(`${assistantParts.some((p) => p.type === 'text') ? '\n\n' : ''}[Stopped: the model kept repeating itself.]`);
        await safeEmit(assistantMessage(assistantParts, turnUsage, { model: agent.model }));
      }
      throw err;
    }

    if (opts.signal?.aborted)
      return { text: fullText, toolCalls: totalToolCalls, usage: cumulative, stop: 'aborted' };

    // A connection can close halfway without any error: what arrived is not an
    // answer, and a tool call in it may lack part of its arguments.
    if (!ended) {
      throw new Error(`provider ${provider.name}: the connection closed before the answer was complete`);
    }
    const cutOff = CUT_OFF.has(finishReason);
    if (pending.size === 0 && (cutOff || finishReason === 'content_filter')) {
      const note = `${assistantText ? '\n\n' : ''}[Answer cut off: ${
        cutOff ? 'the model reached its output limit' : "stopped by the provider's content filter"
      }.]`;
      assistantText += note;
      fullText += note;
      cb.onChunk?.(note);
      pushTextPart(note);
    }

    // Build the model-facing assistant ChatMessage and the persistable
    // assistant MessageRecord in one pass: tool_use parts mirror the
    // tool_calls array on the chat-completions payload.
    const toolCalls =
      pending.size > 0
        ? [...pending.entries()]
            .sort(([a], [b]) => a - b)
            .map(([, rec]) => ({
              id: rec.id,
              type: 'function' as const,
              function: { name: rec.name, arguments: rec.args },
              ...(rec.extra ? { extra_content: rec.extra } : {}),
            }))
        : [];

    // Some providers number the calls of each answer from zero, or give no id.
    for (const tc of toolCalls) {
      if (!replay && (!tc.id || usedCallIds.has(tc.id))) tc.id = `call_${randomUUID().replace(/-/g, '')}`;
      usedCallIds.add(tc.id);
    }

    /** Arguments of each call, or null when they are not whole. */
    const argsOf = new Map<string, object | null>();
    for (const [i, tc] of toolCalls.entries()) {
      let whole = parseToolArgs(tc.function.arguments);
      // The limit can also come before the first argument.
      const last = i === toolCalls.length - 1;
      if (whole && cutOff && last && Object.keys(whole).length === 0) whole = null;
      argsOf.set(tc.id, whole);
      // Servers refuse a conversation with broken JSON in it.
      if (!whole) tc.function.arguments = '{}';
      const parsedArgs = whole ?? {};
      assistantParts.push({
        type: 'tool_use',
        id: tc.id,
        name: tc.function.name,
        args: parsedArgs,
      });
    }

    // Persist the assistant turn (parts + usage). Caller serializes via the
    // session store; we await so writes are ordered.
    const assistantMsg = assistantMessage(assistantParts, turnUsage, { model: agent.model });
    await safeEmit(assistantMsg);

    // Mirror the assistant turn into the chat-completions array for the next iteration.
    chat.push({
      role: 'assistant',
      content: assistantText.length > 0 ? assistantText : null,
      ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      ...(replay ? { replay } : {}),
      ...(reasoningDetails ? { reasoning_details: reasoningDetails } : {}),
    });

    if (toolCalls.length === 0) {
      // A message queued during the last answer keeps the run going.
      if (turn + 1 < maxTurns && (await deliverQueued())) continue;
      return { text: fullText, toolCalls: totalToolCalls, usage: cumulative, stop: 'done' };
    }

    // Sent after the results of every call: none may come between them.
    const images: any[] = [];
    let loopingCall = '';
    for (const tc of toolCalls) {
      const wholeArgs = argsOf.get(tc.id) ?? null;
      const parsedArgs = wholeArgs ?? {};
      cb.onToolCall?.(tc.id, tc.function.name, parsedArgs);
      totalToolCalls++;

      let content = '';
      let attRecords: ToolAttachmentRecord[] | undefined;
      let attachmentsToPass: Array<{ mime: string; base64: string }> | undefined;
      const t = toolByName.get(tc.function.name);
      if (!t) {
        content = `Error: unknown tool "${tc.function.name}"`;
      } else if (!wholeArgs) {
        content = cutOff
          ? 'Error: not run, because the answer reached the output limit before the arguments were complete. Try again with shorter arguments.'
          : 'Error: not run, because the arguments are not a valid JSON object. Send the call again.';
      } else {
        let gateOutcome: 'proceed' | 'reject' | string = 'proceed';
        if (cb.confirmTool) {
          try {
            const decision = await cb.confirmTool(tc.id, tc.function.name, parsedArgs);
            gateOutcome = typeof decision === 'object' ? `Error: ${decision.refused}` : decision === 'reject' ? 'reject' : 'proceed';
          } catch (err) {
            // Treat a thrown gate as a rejection so a buggy UI can never
            // silently auto-approve. The tool message records why.
            gateOutcome = `Error: confirm gate threw: ${err instanceof Error ? err.message : String(err)}`;
          }
        }
        if (gateOutcome === 'proceed') {
          try {
            const result = await t.execute(parsedArgs, toolCtx);
            content = result.content;
            if (result.attachments && result.attachments.length > 0) {
              attRecords = [];
              attachmentsToPass = [];
              const sId = opts.sessionId || 'default';
              for (const att of result.attachments) {
                const ext = mimeToExt(att.mime);
                const id = await saveAttachment(sId, att.data, ext);
                attRecords.push({ mime: att.mime, id });
                attachmentsToPass.push({ mime: att.mime, base64: att.data.toString('base64') });
              }
            }
          } catch (err) {
            content = `Error: ${err instanceof Error ? err.message : String(err)}`;
          }
        } else if (gateOutcome === 'reject') {
          content = 'Error: rejected by user';
        } else {
          content = gateOutcome;
        }
      }

      // Persist the tool turn.
      const toolMsg = toolMessage(tc.id, content, attRecords);
      await safeEmit(toolMsg);

      chat.push({ role: 'tool', tool_call_id: tc.id, content });

      if (attachmentsToPass && attachmentsToPass.length > 0) {
        images.push({ type: 'text', text: 'Attachment from tool:' });
        for (const att of attachmentsToPass) {
          images.push({
            type: 'image_url',
            image_url: {
              url: `data:${att.mime};base64,${att.base64}`,
            },
          });
        }
      }

      cb.onToolResult?.(tc.id, content);
      // An image is always something new: the text beside it may not change.
      const result = content + (attRecords ?? []).map((a) => a.id).join();
      if (repeatedCalls.add(tc.function.name, JSON.stringify(parsedArgs), result)) loopingCall = tc.function.name;
    }
    if (loopingCall && !opts.signal?.aborted) throw new ModelLoop('error.loopCall', { tool: loopingCall, count: LOOP_CALLS });
    if (images.length > 0) chat.push({ role: 'user', content: images });
  }

  return { text: fullText, toolCalls: totalToolCalls, usage: cumulative, stop: 'max_turns' };
}

const DRAFT_EVERY_MS = 250;

/** What a server that refuses a request says of it. */
class Refusal extends Error {
  constructor(
    message: string,
    readonly tooLong: boolean,
  ) {
    super(message);
  }
}

/** The conversation with something to do at its end, in the last user turn when
 *  it ends with one: some servers refuse two in a row. */
function withInstructions(messages: ChatMessage[], text: string): ChatMessage[] {
  const last = messages[messages.length - 1];
  if (last?.role !== 'user') return [...messages, { role: 'user', content: text }];
  const content =
    typeof last.content === 'string' ? `${last.content}\n\n${text}` : [...last.content, { type: 'text' as const, text }];
  return [...messages.slice(0, -1), { ...last, content }];
}

/** The finish reasons that mean the model ran out of tokens, in every format. */
const CUT_OFF = new Set(['length', 'max_tokens', 'max_output_tokens', 'model_context_window_exceeded']);

/** The arguments of a tool call, or null when they are not a JSON object. */
function parseToolArgs(json: string): object | null {
  try {
    const args = json.trim() ? JSON.parse(json) : {};
    if (args === null) return {};
    return typeof args === 'object' && !Array.isArray(args) ? args : null;
  } catch {
    return null;
  }
}

function mimeToExt(mime: string): string {
  const map: Record<string, string> = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'application/pdf': '.pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
    'application/vnd.ms-excel': '.xls',
    'text/plain': '.txt',
    'text/markdown': '.md',
    'application/json': '.json',
  };
  return map[mime.toLowerCase()] || '';
}
