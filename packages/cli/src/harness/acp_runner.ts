// ACP runner: implements the same run() contract as loop.ts by driving an
// Agent Client Protocol agent (claude-agent-acp, codex-acp, agy_acp_server, …)
// over JSON-RPC/stdio. The agent owns the loop and its tools; caretaker owns
// the permission policy (acp_policy.ts), display persistence (cb.onMessage),
// and session continuity (acpSessionId + session/load when supported).
//
// System prompt is fabricated client-side (ACP has no system-prompt field):
// the stable context block (agent systemPrompt + context files minus the
// runner's self-loaded ones — the mirror of claude-code's
// --append-system-prompt) rides the FIRST turn of each ACP session; volatile
// parts (<memories>, voice block) ride every turn. Under ACP the prompt enters
// history and accumulates, hence the split.

import { agentDirNote, reachableAgentDir } from './agent_dir.js';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  ContentBlock,
  InitializeResponse,
  PromptResponse,
  SessionNotification,
  McpServer,
  Usage,
  SessionModeState,
  NewSessionResponse,
} from '@agentclientprotocol/sdk/unstable';
import type { RunOptions, RunCallbacks, RunResult } from './loop.js';
import type { AssistantUsage } from './provider.js';
import type { AssistantPart, MessageRecord, ReportedContext } from '../session/types.js';
import { loadContextFiles, formatContextBlock, resolveFileReferences } from './context_files.js';
import { buildMemoriesBlock } from './memory_recall.js';
import { VOICE_CONVERSATION_PRELUDE } from './prelude.js';
import { foldHistory } from './claude_code_runner.js';
import {
  decidePermission,
  buildPermissionResponse,
  chatModeId,
  confinedModeId,
  refusalNote,
  ASKING_MODES,
  type AcpRunExtras,
  isChatMode,
} from './acp_policy.js';
import { attachmentBlocks, withAttachmentPaths } from './acp_attachments.js';
import { isAcpCommand, loadAcpCommands, saveAcpCommands } from './acp_commands.js';
import { applyModel, modelInUse, modelsOf } from './acp_models.js';
import { anyAgentOf, applyReasoning, movedLevel, reasoningOf, saveAcpReasoning } from './acp_reasoning.js';
import { reasoningChanged, type ReasoningMenu } from './reasoning.js';
import type { ModelsResult } from './models.js';
import { acquireAcpAgent, dropAcpAgent, releaseAcpAgent, type AcpAgentHandle } from './acp_pool.js';
import { readSession, updateAcpSessionId, updateSessionReasoning, assistantMessage, toolMessage } from '../session/store.js';
import { loadConfig, loadMcpServers } from '../store/json.js';
import { probeServerRuntime, resolvedServerRuntime } from '../mcp/client.js';
import { MEMORY_SERVER, isMemoryCall, memoryServer } from '../mcp/memory_server.js';
import { wrappedMcpCall, type AnnouncedCall, type McpCall } from './acp_calls.js';

/** Extension by which an agent takes a message into the turn it is running
 *  (claude-agent-acp, codex-acp), advertised in `_meta.steering.supported`. */
const STEER_METHOD = '_session/steering';

const CANCEL_GRACE_MS = 5_000;

/** Agent's configured MCP servers + per-run extras (task bridge) as ACP shapes.
 *  A configured server that does not answer is left out and named in
 *  `unreachable`: some agents (Antigravity) fail the whole turn over one. */
async function resolveAcpMcpServers(
  serverIds: string[],
  extra: AcpRunExtras['extraMcpServers'],
): Promise<{ mcpServers: McpServer[]; unreachable: string[] }> {
  const unreachable: string[] = [];
  const configured = serverIds.length > 0 ? (await loadMcpServers()).servers : [];
  // Together, so that several dead servers cost the wait of one.
  const resolved = await Promise.all(
    serverIds.map(async (id): Promise<McpServer | null> => {
      const cfg = configured.find((s) => s.id === id);
      if (!cfg) return null;
      const r = await resolvedServerRuntime(cfg).catch(() => null);
      if (!r) {
        console.warn(`[acp] skipping MCP server "${id}" (disabled or no usable credentials)`);
        return null;
      }
      try {
        await probeServerRuntime(r);
      } catch (err) {
        console.warn(`[acp] skipping MCP server "${cfg.name}": ${err instanceof Error ? err.message : String(err)}`);
        unreachable.push(cfg.name);
        return null;
      }
      if (r.type === 'stdio') {
        return {
          name: id,
          command: r.command,
          args: r.args ?? [],
          env: Object.entries(r.env ?? {}).map(([name, value]) => ({ name, value })),
        };
      }
      return {
        type: 'http',
        name: id,
        url: r.url,
        headers: Object.entries(r.headers ?? {}).map(([name, value]) => ({ name, value })),
      };
    }),
  );
  const mcpServers = resolved.filter((s) => s !== null);
  for (const [name, def] of Object.entries(extra ?? {})) {
    mcpServers.push({
      type: 'http',
      name,
      url: def.url,
      headers: Object.entries(def.headers ?? {}).map(([n, v]) => ({ name: n, value: v })),
    });
  }
  return { mcpServers, unreachable };
}

/** memory_read, under the same switch as the <memories> block. Never throws:
 *  without it the agent still has the titles. */
async function memoryExtra(opts: RunOptions, handle: AcpAgentHandle): Promise<AcpRunExtras['extraMcpServers']> {
  if (opts.skipMemoryRecall || !handle.init.agentCapabilities?.mcpCapabilities?.http) return {};
  try {
    return (await loadConfig()).memory ? { [MEMORY_SERVER]: await memoryServer() } : {};
  } catch (err) {
    console.warn('[acp] memory_read is not available to this session:', err);
    return {};
  }
}

/** Session-cumulative → per-turn usage (clamped; unknown baseline = full total). */
function diffUsage(prev: Usage | undefined, cur: Usage): AssistantUsage {
  const d = (a: number, b: number | undefined) => Math.max(0, a - (b ?? 0));
  const usage: AssistantUsage = {
    input: d(cur.inputTokens, prev?.inputTokens),
    output: d(cur.outputTokens, prev?.outputTokens),
  };
  if (cur.cachedReadTokens != null)
    usage.cacheRead = d(cur.cachedReadTokens, prev?.cachedReadTokens ?? undefined);
  if (cur.cachedWriteTokens != null)
    usage.cacheWrite = d(cur.cachedWriteTokens, prev?.cachedWriteTokens ?? undefined);
  return usage;
}

/** claude-agent-acp harness notices (hook output, warnings) are demoted to
 *  the thinking channel: visible but collapsed, out of the persisted reply
 *  text and out of TTS. Two signals, in order:
 *  1. `_meta.claudeCode.kind === 'informational'` on the chunk — the marker
 *     https://github.com/agentclientprotocol/claude-agent-acp/issues/1042
 *     landed (PR #1055, 2026-09-23). Covers every level, including 'info'
 *     chunks that carry no visible prefix.
 *  2. Fallback for pre-#1055 adapters (pinned npx versions): the folded
 *     `**Notice:** …` / `**Warning:** …` / `**Error:** …` text prefix. A
 *     notice arrives as ONE complete chunk, so only a whole-chunk prefix
 *     match counts — model deltas that merely contain a bold label
 *     mid-stream stay untouched. Drop this arm when pre-fix adapters are no
 *     longer a concern. */
const ADAPTER_NOTICE_RE = /^\*\*(Notice|Warning|Error):\*\* /;
export function isAdapterNotice(text: string, meta?: unknown): boolean {
  const kind = (meta as { claudeCode?: { kind?: string } } | null | undefined)?.claudeCode?.kind;
  if (kind === 'informational') return true;
  return ADAPTER_NOTICE_RE.test(text);
}

function extractToolResultText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content
    .map((c: any) =>
      c?.type === 'content' && c.content?.type === 'text' ? String(c.content.text) : '',
    )
    .filter(Boolean)
    .join('\n');
}

/** ACP `auth_required` (JSON-RPC -32000) on session/new. The agent owns the
 *  login flow (OAuth in the browser, device code, …): the client only picks a
 *  method and calls `authenticate`, then retries. Credentials persist on the
 *  agent's side, so this is a first-run affair. */
function isAuthRequired(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === -32000;
}

async function newSessionWithAuth(
  handle: AcpAgentHandle,
  params: { cwd: string; mcpServers: McpServer[]; _meta?: Record<string, unknown> },
  provider: RunOptions['provider'],
  extras: AcpRunExtras,
  cb: RunCallbacks,
): Promise<NewSessionResponse> {
  try {
    return await handle.conn.agent.request('session/new', params);
  } catch (err) {
    if (!isAuthRequired(err)) throw err;
    const methods = handle.init.authMethods ?? [];
    const names = methods.map((m) => `${m.id} (${m.name})`).join(', ') || 'none advertised';
    if ((extras.mode ?? 'interactive') !== 'interactive') {
      // Unattended: nobody is there to finish a browser login, and a pending
      // OAuth would just burn the run's wall-clock budget.
      throw new Error(
        `acp agent "${provider.name}" requires authentication (methods: ${names}) — run one interactive chat with it to log in first`,
      );
    }
    const method = methods[0];
    if (!method) {
      throw new Error(
        `acp agent "${provider.name}" requires authentication but advertises no auth method — log in with the agent's own CLI first`,
      );
    }
    // ponytail: the first advertised method is the agent's own default (what its
    // CLI would pick); a per-provider override is the upgrade path when someone
    // needs e.g. oauth-business over oauth-personal.
    cb.onThinking?.(
      `Authentication required — starting "${method.name}" (${method.id}); the agent may open your browser. Available methods: ${names}.`,
    );
    try {
      await handle.conn.agent.request('authenticate', { methodId: method.id });
    } catch (e) {
      throw new Error(
        `acp authentication "${method.id}" failed for provider "${provider.name}": ${(e as Error)?.message ?? e} (methods: ${names})`,
      );
    }
    return await handle.conn.agent.request('session/new', params);
  }
}

/** What claude-agent-acp takes with a new session, and other agents ignore: here
 *  it makes Claude a plain model, without its tools, the user's hooks, plugins
 *  and memory files, and without a conversation left in Claude's own list. */
export function claudeJudgeMeta(init: InitializeResponse, systemPrompt: string): Record<string, unknown> | undefined {
  if (!init.agentInfo?.name.includes('claude-agent-acp')) return undefined;
  return {
    systemPrompt,
    claudeCode: { options: { tools: [], settingSources: [], strictMcpConfig: true, persistSession: false } },
  };
}

/** A confined run needs the agent to ask, or the policy never sees the call. */
async function confine(handle: AcpAgentHandle, agentName: string): Promise<void> {
  const { conn, acpSessionId } = handle;
  const modes = handle.modes && { ...handle.modes, currentModeId: handle.modeId ?? handle.modes.currentModeId };
  const confined = confinedModeId(modes);
  if (confined) {
    try {
      await conn.agent.request('session/set_mode', { sessionId: acpSessionId!, modeId: confined });
      handle.modeId = confined;
    } catch (err) {
      console.warn(`[acp] session/set_mode "${confined}" failed; the agent may not ask before writing:`, err);
    }
  } else if (!modes || !ASKING_MODES.includes(modes.currentModeId)) {
    console.warn(`[acp] agent "${agentName}" advertises no session mode known to ask before writing; a confined run relies on its own permission mode`);
  }
}

/** Start an agent that is to answer one question as the supervisor: no context
 *  files, no tools where the agent lets a client take them away, the model named
 *  by `AgentConfig.model`. Nothing is sent to the model. `signal` ends the child
 *  at any time, so it must not outlive the start. */
export async function openAcpJudge(
  agent: RunOptions['agent'],
  provider: RunOptions['provider'],
  cwd: string,
  signal: AbortSignal,
): Promise<AcpAgentHandle> {
  const handle = await acquireAcpAgent(provider, null, undefined, signal);
  try {
    const _meta = claudeJudgeMeta(handle.init, await resolveFileReferences(agent.systemPrompt, agent.workingDir || cwd));
    const params = { cwd, mcpServers: [], ...(_meta ? { _meta } : {}) };
    const session = await newSessionWithAuth(handle, params, provider, { mode: 'deny-all' }, {});
    handle.acpSessionId = session.sessionId;
    handle.models = modelsOf(session);
    handle.reasoning = reasoningOf(session);
    const kept = await applyModel(handle, agent.model);
    if (kept) console.warn(`[acp] ${kept}`);
    await applyReasoning(handle, agent.reasoning ?? '');
    handle.modes = session.modes;
    handle.modeId = session.modes?.currentModeId;
    // Without a place of their own, the instructions go with the question.
    handle.contextOwed = _meta ? undefined : 0;
    await confine(handle, agent.name);
    return handle;
  } catch (err) {
    releaseAcpAgent(null, handle);
    throw err;
  }
}

/** The first start of an npx agent downloads it. */
const ASK_TIMEOUT_MS = 90_000;

/** How many times a run goes on after a refusal that ended the agent's turn. */
const MAX_REFUSED_TURNS = 5;

/** Ask an agent about itself: it is started in an empty directory and a session
 *  opened, to which nothing is sent. Without a login there is no session. */
async function askAgent<T>(
  provider: RunOptions['provider'],
  signal: AbortSignal | undefined,
  ask: (handle: AcpAgentHandle) => T | Promise<T>,
): Promise<T> {
  const timeout = AbortSignal.timeout(ASK_TIMEOUT_MS);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'caretaker-models-'));
  let handle: AcpAgentHandle | undefined;
  try {
    handle = await acquireAcpAgent(provider, null, undefined, stop);
    const session = await newSessionWithAuth(handle, { cwd, mcpServers: [] }, provider, { mode: 'deny-all' }, {});
    handle.acpSessionId = session.sessionId;
    handle.models = modelsOf(session);
    handle.reasoning = reasoningOf(session);
    return await ask(handle);
  } catch (err) {
    throw stop.aborted ? new Error(`"${provider.name}" did not answer in time.`) : err;
  } finally {
    if (handle) releaseAcpAgent(null, handle);
    await rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}

/** The models an agent offers, by id, with their names and the one it uses on its own. */
export async function listAcpModels(provider: RunOptions['provider'], signal?: AbortSignal): Promise<ModelsResult> {
  try {
    const models = await askAgent(provider, signal, (handle) => handle.models);
    if (!models?.choices.length) return { ok: false, error: `"${provider.name}" does not say which models it has.` };
    return {
      ok: true,
      ids: models.choices.map((c) => c.value),
      names: Object.fromEntries(models.choices.map((c) => [c.value, c.name])),
      current: modelInUse(models),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** The reasoning levels an agent has with `model` ('' = its own), kept for the
 *  new chats of every agent on that provider. */
export function readAcpReasoning(provider: RunOptions['provider'], model: string, signal?: AbortSignal): Promise<ReasoningMenu | null> {
  return askAgent(provider, signal, async (handle) => {
    // Not the levels of another model.
    if (await applyModel(handle, model)) return null;
    await saveAcpReasoning({ id: anyAgentOf(provider), model }, provider, handle);
    return handle.reasoning ? { levels: handle.reasoning.levels, current: handle.reasoning.current } : null;
  });
}

export async function runAcp(opts: RunOptions, cb: RunCallbacks = {}): Promise<RunResult> {
  const { agent, provider } = opts;
  const extras: AcpRunExtras = opts.acp ?? {};
  const workingDir = opts.workingDir ?? process.cwd();
  const safeEmit = async (fn: (() => void | Promise<void>) | undefined) => {
    try {
      await fn?.();
    } catch (err) {
      console.warn('[acp] callback error:', err);
    }
  };

  // 1. Stable context block (mirror of claude-code's --append-system-prompt,
  //    minus files this runner self-loads).
  const selfLoaded = new Set(provider.selfLoadedContextFiles ?? []);
  const ownDir = opts.agentDir ?? agent.workingDir;
  const agentDir = extras.judge ? undefined : await reachableAgentDir(ownDir, workingDir, opts.guardedDir);
  const sys = await resolveFileReferences(agent.systemPrompt ?? '', ownDir || workingDir);
  const ctxEntries = (extras.judge ? [] : await loadContextFiles(workingDir)).filter(
    (e) => !selfLoaded.has(path.basename(e.path)),
  );
  const stableBlock = [sys, agentDirNote(agentDir), ctxEntries.length ? formatContextBlock(ctxEntries) : '']
    .filter(Boolean)
    .join('\n\n');

  // 2. Volatile per-turn block.
  const memoriesBlock = opts.skipMemoryRecall
    ? ''
    : await buildMemoriesBlock(opts.prompt, workingDir, opts.memoryProjectId);
  const volatileBlock = [memoriesBlock, opts.pluginInstructions ?? '', opts.voiceConversation ? VOICE_CONVERSATION_PRELUDE : '']
    .filter(Boolean)
    .join('\n\n');

  // 3. Acquire child (pooled per caretaker session; ephemeral otherwise).
  const poolKey = opts.sessionId ? `${agent.id}:${opts.sessionId}` : null;
  // Only chats teach the menu: a task runs in a worktree, whose commands differ.
  const onCommands = poolKey
    ? (commands: unknown) => void saveAcpCommands(agent.id, provider.name, commands, workingDir)
    : undefined;
  let handle: AcpAgentHandle;
  try {
    handle = extras.judge ?? (await acquireAcpAgent(provider, poolKey, onCommands));
    // The user has made a chat coordinate: its session may lack the tools for
    // that, and the agent may remember what it was allowed "always", which it
    // would no longer ask about. Both are settled when a session is opened.
    if (poolKey && handle.acpSessionId && extras.mode === 'coordinator' && !handle.coordinates) {
      dropAcpAgent(poolKey);
      handle = await acquireAcpAgent(provider, poolKey, onCommands);
    }
    handle.coordinates = extras.mode === 'coordinator';
  } catch (err: any) {
    throw new Error(
      `acp runner failed to start the agent for provider "${provider.name}": ${err?.message ?? err} ` +
        `(is it installed and authenticated? Log in with the agent's own CLI first.)`,
    );
  }

  const killNow = () => handle.kill();
  if (extras.judge) opts.signal?.addEventListener('abort', killNow, { once: true });

  // 4. Turn accumulation state.
  let parts: AssistantPart[] = [];
  // Tool results are persisted after the assistant record, so a reader always
  // meets the tool_use part before its result. There is one assistant record per
  // turn, unless a queued message lands in the middle of it.
  let toolMessages: ReturnType<typeof toolMessage>[] = [];
  const openTools = new Set<string>();
  const memoryCalls = new Set<string>();
  // The MCP calls Antigravity wraps in a tool of its own, by id: a permission
  // request may carry only the id of a call already announced.
  const wrapped = new Map<string, McpCall>();
  // How each call was announced: what comes later may leave out the name.
  const announced = new Map<string, AnnouncedCall>();
  const mcpCallOf = (c: AnnouncedCall & { toolCallId: string }): McpCall | null => {
    const first = announced.get(c.toolCallId);
    const all = { name: c.name ?? first?.name, title: c.title ?? first?.title, rawInput: c.rawInput ?? first?.rawInput };
    return wrappedMcpCall(all, serverNames);
  };
  const serverNames = [...(agent.mcpServers ?? []), ...Object.keys(extras.extraMcpServers ?? {}), MEMORY_SERVER];
  let context: ReportedContext | undefined;
  const persistSoFar = async (usage?: AssistantUsage) => {
    const [p, t] = [parts, toolMessages];
    parts = [];
    toolMessages = [];
    if (p.length > 0) await safeEmit(() => cb.onMessage?.(assistantMessage(p, usage, { model: modelInUse(handle.models), context })));
    for (const m of t) await safeEmit(() => cb.onMessage?.(m));
  };

  // Queued messages. `steered` waits to be persisted, `unsent` to be the next
  // prompt, because the agent had already finished when it was offered.
  let steered: MessageRecord[] = [];
  let steeredNote = '';
  const unsent: MessageRecord[] = [];
  let steering: Promise<void> | null = null;
  const canSteer =
    !!opts.takeQueued &&
    (handle.init._meta as { steering?: { supported?: unknown } } | null | undefined)?.steering?.supported === true;
  const persistSteered = async () => {
    if (steered.length === 0 || openTools.size > 0) return;
    const [records, note] = [steered, steeredNote];
    steered = [];
    steeredNote = '';
    await persistSoFar();
    for (const r of records) await safeEmit(() => cb.onMessage?.(r));
    await tellUser(note);
  };
  /** Offer the queue at a tool boundary: the agent reads it with the results. */
  const steer = () => {
    if (!canSteer || steering || unsent.length > 0 || aborted) return;
    steering = (async () => {
      const queued = await opts.takeQueued!();
      if (!queued) return;
      const { prompt, note } = await promptOf(queued.expanded ?? queued.content, queued.attachments);
      try {
        const res = (await (handle.conn.agent.request as (m: string, p: unknown) => Promise<unknown>)(STEER_METHOD, {
          sessionId: handle.acpSessionId,
          prompt,
          _meta: { steering: { idleBehavior: 'promptRequired' } },
        })) as { outcome?: string };
        if (res?.outcome !== 'injected') unsent.push(queued);
      } catch (err) {
        console.warn('[acp] steering failed; the message goes as the next prompt:', err);
        unsent.push(queued);
      }
      if (unsent.length > 0) return;
      steered.push(queued);
      steeredNote = note;
      await persistSteered();
    })().finally(() => {
      steering = null;
    });
  };
  // Set by a refusal of the policy, until the agent writes something after it.
  let refused: string | undefined;
  let refusedTurns = 0;
  let text = '';
  let toolCalls = 0;
  const pushText = (t: string) => {
    text += t;
    const last = parts[parts.length - 1];
    if (last && last.type === 'text') last.text += t;
    else parts.push({ type: 'text', text: t });
  };
  /** A line of caretaker's own in the answer, where it stays with the chat. */
  const tellUser = async (note: string) => {
    if (!note) return;
    pushText(`${note}\n\n`);
    await safeEmit(() => cb.onChunk?.(`${note}\n\n`));
  };
  /** The text first: agents look for their commands at the start. A message may
   *  be files alone, and some models refuse an empty text. */
  const promptOf = async (message: string, attachments: MessageRecord['attachments']) => {
    const takesImages = handle.init.agentCapabilities?.promptCapabilities?.image === true;
    const { blocks, note } = await attachmentBlocks(attachments, opts.sessionId, takesImages);
    const prompt: ContentBlock[] = message || blocks.length === 0 ? [{ type: 'text', text: message }, ...blocks] : blocks;
    return { prompt, note };
  };

  const onUpdate = async (n: SessionNotification) => {
    const u = n.update;
    switch (u.sessionUpdate) {
      case 'agent_message_chunk':
        if (u.content.type === 'text') {
          if (isAdapterNotice(u.content.text, (u as { _meta?: unknown })._meta)) {
            // Adapter harness notice (see isAdapterNotice / issue #1042):
            // demote to thinking instead of polluting the reply.
            await safeEmit(() => cb.onThinking?.((u.content as any).text));
            break;
          }
          if (u.content.text.trim()) refused = undefined;
          pushText(u.content.text);
          await safeEmit(() => cb.onChunk?.((u.content as any).text));
        }
        break;
      case 'agent_thought_chunk':
        if (u.content.type === 'text') await safeEmit(() => cb.onThinking?.((u.content as any).text));
        break;
      case 'tool_call': {
        toolCalls += 1;
        openTools.add(u.toolCallId);
        announced.set(u.toolCallId, { name: u.name, title: u.title, rawInput: u.rawInput });
        const mcp = mcpCallOf(u);
        if (mcp) wrapped.set(u.toolCallId, mcp);
        const name = mcp?.name ?? u.name ?? u.title;
        const args = mcp?.args ?? u.rawInput ?? {};
        if (isMemoryCall(u) || isMemoryCall({ name })) memoryCalls.add(u.toolCallId);
        parts.push({ type: 'tool_use', id: u.toolCallId, name, args });
        await safeEmit(() => cb.onToolCall?.(u.toolCallId, name, args));
        steer();
        break;
      }
      case 'tool_call_update': {
        // Agents may report a call before its input exists (claude-agent-acp
        // sends `rawInput: {}` at stream start) and deliver the input in later
        // updates: refine the stored part and re-emit under the same id. The
        // input that arrives late may be Antigravity's wrapper: then the
        // call's name changes too (kept even once the part was persisted).
        const part = parts.find((p) => p.type === 'tool_use' && p.id === u.toolCallId);
        const mcp = mcpCallOf(u);
        if (mcp) {
          wrapped.set(u.toolCallId, mcp);
          if (isMemoryCall({ name: mcp.name })) memoryCalls.add(u.toolCallId);
        }
        if (part?.type === 'tool_use' && u.rawInput != null) {
          const nextName = mcp?.name ?? part.name;
          const nextArgs = mcp?.args ?? u.rawInput;
          if (nextName !== part.name || JSON.stringify(nextArgs) !== JSON.stringify(part.args)) {
            part.name = nextName;
            part.args = nextArgs;
            await safeEmit(() => cb.onToolCall?.(u.toolCallId, part.name, part.args));
          }
        }
        if (u.status === 'completed' || u.status === 'failed') {
          const known = part?.type === 'tool_use' ? part : wrapped.get(u.toolCallId);
          const resultText = (known && extras.ownAnswer?.(known.name, known.args)) ?? extractToolResultText(u.content);
          await safeEmit(() => cb.onToolResult?.(u.toolCallId, resultText));
          toolMessages.push(toolMessage(u.toolCallId, resultText));
          openTools.delete(u.toolCallId);
          await persistSteered();
          steer();
        }
        break;
      }
      case 'usage_update':
        context = { used: u.used, size: u.size };
        await safeEmit(() => cb.onContext?.(context!));
        break;
      default:
        break; // plan / mode updates: not rendered in v1
    }
  };

  const onPermission = async (req: Parameters<typeof decidePermission>[0]) => {
    // Reading a memory is never asked nor judged, as for native agents. A request
    // may carry only the id of a call already announced.
    const mcp = mcpCallOf(req.toolCall) ?? wrapped.get(req.toolCall.toolCallId);
    if (isMemoryCall(req.toolCall) || memoryCalls.has(req.toolCall.toolCallId) || (mcp && isMemoryCall({ name: mcp.name }))) {
      return buildPermissionResponse(req.options, 'once');
    }
    // Some agents declare every MCP call as a command (Antigravity: `execute`),
    // which the confined modes refuse before anyone is asked.
    const decision = decidePermission(mcp ? { ...req, toolCall: { ...req.toolCall, kind: 'other' } } : req, extras);
    if (decision === 'allow') return buildPermissionResponse(req.options, 'once');
    if (decision === 'deny') {
      refused = refusalNote(req, extras);
      return buildPermissionResponse(req.options, 'deny');
    }
    // 'ask' → the ordinary confirm gate; no gate wired means allow (the caller
    // decides which surfaces gate, same contract as the native loop).
    if (!cb.confirmTool) return buildPermissionResponse(req.options, 'once');
    const name = mcp?.name ?? req.toolCall.name ?? req.toolCall.title ?? 'tool';
    const answer = await cb.confirmTool(
      req.toolCall.toolCallId,
      String(name),
      mcp?.args ?? req.toolCall.rawInput ?? {},
    );
    return buildPermissionResponse(req.options, typeof answer === 'object' ? 'reject' : answer);
  };

  let stopReason: PromptResponse['stopReason'] | 'error' = 'error';
  let usage: AssistantUsage = { input: 0, output: 0 };
  let aborted = false;
  let graceTimer: NodeJS.Timeout | undefined;

  try {
    // 5. Resolve the ACP session: pooled live id → persisted id via
    //    session/load (capability-gated) → session/new (+ folded history).
    let acpSessionId = handle.acpSessionId;
    let missingServers = '';
    if (!acpSessionId) {
      // Only here: an open session keeps the servers it was opened with.
      const { mcpServers, unreachable } = await resolveAcpMcpServers(agent.mcpServers ?? [], {
        ...extras.extraMcpServers,
        ...(await memoryExtra(opts, handle)),
      });
      if (unreachable.length > 0) {
        missingServers = `These MCP servers do not answer, so this conversation goes on without their tools: ${unreachable.join(', ')}.`;
        await safeEmit(() => cb.onThinking?.(`${missingServers} Once they answer again, start a new chat to have them.\n`));
      }
      let persisted: string | undefined;
      let modes: SessionModeState | null | undefined;
      // Only an agent that advertises it may be sent more than one directory.
      const place = {
        cwd: workingDir,
        ...(agentDir && handle.init.agentCapabilities?.sessionCapabilities?.additionalDirectories
          ? { additionalDirectories: [agentDir] }
          : {}),
      };
      if (opts.sessionId) {
        try {
          persisted = (await readSession(agent.id, opts.sessionId)).meta.acpSessionId;
        } catch {
          /* new session */
        }
      }
      if (persisted && handle.init.agentCapabilities?.loadSession) {
        // Load BEFORE arming the binding: the replayed history streams as
        // session/update notifications we deliberately drop (our own store
        // already has the conversation).
        try {
          const loadRes = await handle.conn.agent.request('session/load', {
            sessionId: persisted,
            ...place,
            mcpServers,
          });
          modes = loadRes.modes;
          handle.models = modelsOf(loadRes);
          handle.reasoning = reasoningOf(loadRes);
          acpSessionId = persisted;
        } catch (err) {
          console.warn(`[acp] session/load "${persisted}" failed; starting fresh:`, err);
        }
      }
      if (!acpSessionId) {
        const res = await newSessionWithAuth(
          handle,
          { ...place, mcpServers },
          provider,
          extras,
          cb,
        );
        acpSessionId = res.sessionId;
        modes = res.modes;
        handle.models = modelsOf(res);
        handle.reasoning = reasoningOf(res);
        handle.contextOwed = opts.history?.length ?? 0;
      }
      handle.acpSessionId = acpSessionId;

      handle.modes = modes;
      handle.modeId = modes?.currentModeId;

      if (extras.mode === 'planner' || extras.mode === 'coordinator' || extras.mode === 'deny-all') await confine(handle, agent.name);
    }
    // At every turn: a Telegram conversation keeps its child, whose mode may be
    // the one of a turn without supervisor.
    // In a container too: a shell call it does not ask about runs on the host.
    if (extras.docker || (extras.mode === 'unattended' && extras.supervised)) await confine(handle, agent.name);

    // Agent-level session mode (AgentConfig.acpMode): pin the agent to one of its
    // OWN permission modes. Only for interactive-policy runs — task runs' policy
    // (unattended/planner/deny-all) stays authoritative. Looked at every turn,
    // because the supervisor can be turned on and off in the middle of a chat.
    // Unknown/unadvertised modes warn and continue: a wrong id must never brick it.
    if ((extras.mode ?? 'interactive') === 'interactive' && !extras.docker) {
      const wantMode = chatModeId(agent.acpMode?.trim(), extras.supervised, handle.modes) ?? handle.modes?.currentModeId;
      if (wantMode && wantMode !== handle.modeId) {
        handle.modeId = wantMode;
        if (!handle.modes?.availableModes.some((m) => m.id === wantMode)) {
          console.warn(
            `[acp] agent "${agent.name}": acpMode "${wantMode}" is not among the agent's advertised modes — ignored`,
          );
        } else {
          try {
            await handle.conn.agent.request('session/set_mode', { sessionId: acpSessionId, modeId: wantMode });
          } catch (err) {
            console.warn(`[acp] session/set_mode "${wantMode}" failed:`, err);
          }
        }
      }
    }

    // Every turn too: the agent's settings may have changed since the last. A
    // judge has had its model already.
    if (!extras.judge) {
      const kept = await applyModel(handle, agent.model).catch((err) => `Setting the model "${agent.model}" failed: ${err?.message ?? err}`);
      if (kept) {
        console.warn(`[acp] agent "${agent.name}": ${kept}`);
        cb.onThinking?.(kept);
      }
    }
    let level = opts.reasoning ?? '';
    /** When the agent moved to another level by itself, that is the
     *  conversation's from now on, unless the user has chosen again meanwhile. */
    const followLevel = async () => {
      const from = level;
      const moved = from === handle.wishedLevel ? movedLevel(handle) : undefined;
      if (moved === undefined) return;
      level = moved;
      if (opts.sessionId) await updateSessionReasoning({ agentId: agent.id, id: opts.sessionId }, moved, from);
    };
    const tellLevels = async () => {
      await saveAcpReasoning(agent, provider, handle);
      reasoningChanged(agent.id);
    };
    if (!extras.judge) {
      await safeEmit(followLevel);
      await applyReasoning(handle, level);
      await safeEmit(tellLevels);
    }
    let toldModel = '';
    const tellModel = () => {
      const model = modelInUse(handle.models);
      if (model && model !== toldModel) cb.onModel?.((toldModel = model));
    };
    tellModel();
    const onOptions = () => {
      tellModel();
      if (!extras.judge) void safeEmit(followLevel).then(() => safeEmit(tellLevels));
    };

    // 6. Prompt blocks: stable context on the session's first turn; volatile
    //    every turn; history folded only into a brand-new session. A command of
    //    the agent goes without them, because agents look for it at the start of the
    //    prompt: what the session was owed waits for the next ordinary turn.
    const blocks: ContentBlock[] = [];
    let note: string;
    if (isAcpCommand(opts.prompt, await loadAcpCommands(agent.id, provider.name, workingDir))) {
      const message = await promptOf(opts.prompt, opts.promptAttachments);
      blocks.push(...message.prompt);
      note = message.note;
    } else {
      const owed = handle.contextOwed;
      handle.contextOwed = undefined;
      if (owed !== undefined && stableBlock) {
        blocks.push({ type: 'text', text: `<caretaker-context>\n${stableBlock}\n</caretaker-context>` });
      }
      if (volatileBlock) blocks.push({ type: 'text', text: volatileBlock });
      // The notice is not saved with the conversation: the answer is. Only a
      // chat is asked for it, because other runs may have a format to answer in.
      if (missingServers) {
        const chat = isChatMode(extras.mode);
        blocks.push({ type: 'text', text: chat ? `${missingServers} Tell the user so in your answer.` : missingServers });
      }
      const past = owed ? withAttachmentPaths(opts.history?.slice(0, owed) ?? [], opts.sessionId) : undefined;
      const message = await promptOf(foldHistory(past, opts.prompt), opts.promptAttachments);
      blocks.push(...message.prompt);
      note = message.note;
      // Saved only now: a session that never got its context must not be
      // resumed as if it had, should the child go away in the meantime.
      if (owed !== undefined && opts.sessionId) {
        try {
          await updateAcpSessionId({ agentId: agent.id, id: opts.sessionId }, acpSessionId);
        } catch (err) {
          console.warn('[acp] failed to persist session id:', err);
        }
      }
    }

    // 7. Arm the binding, wire abort, send the prompt.
    handle.binding.current = { acpSessionId, onUpdate, onOptions, onPermission };
    const onAbort = () => {
      aborted = true;
      void handle.conn.agent.notify('session/cancel', { sessionId: acpSessionId! }).catch(() => {});
      graceTimer = setTimeout(() => handle.kill(), CANCEL_GRACE_MS);
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      if (opts.signal?.aborted) {
        // addEventListener never fires for a signal aborted BEFORE registration
        // (e.g. a Pause or wall-clock budget landing during session setup) —
        // without this check the prompt would run un-cancellable, and a wedged
        // agent would hang the turn forever.
        aborted = true;
        return { text, toolCalls, usage, stop: 'aborted' };
      }
      let prompt = blocks;
      for (;;) {
        await tellUser(note);
        const res = await handle.conn.agent.request('session/prompt', {
          sessionId: acpSessionId,
          prompt,
        });
        stopReason = res.stopReason;
        if (res.usage) {
          usage = diffUsage(handle.lastUsage, res.usage);
          handle.lastUsage = res.usage;
          await safeEmit(() => cb.onUsage?.(usage));
        }
        if (steering) await steering;
        const next = unsent.shift();
        // Some agents end the turn at a refusal, as if the user had stopped them.
        if (!next && refused && !aborted && stopReason === 'end_turn' && refusedTurns++ < MAX_REFUSED_TURNS) {
          prompt = [{ type: 'text', text: refused }];
          note = '';
          refused = undefined;
          await persistSoFar(usage);
          if (!aborted) continue;
        }
        if (!next) break;
        refused = undefined;
        await persistSoFar(usage);
        await safeEmit(() => cb.onMessage?.(next));
        if (aborted || stopReason === 'cancelled') break;
        ({ prompt, note } = await promptOf(next.expanded ?? next.content, next.attachments));
      }
    } finally {
      opts.signal?.removeEventListener('abort', onAbort);
      if (graceTimer) clearTimeout(graceTimer);
      handle.binding.current = null;
    }

    openTools.clear();
    await persistSteered();
    await persistSoFar(usage);

    if (aborted || stopReason === 'cancelled') return { text, toolCalls, usage, stop: 'aborted' };
    if (stopReason === 'max_turn_requests') return { text, toolCalls, usage, stop: 'max_turns' };
    return { text, toolCalls, usage, stop: 'done' };
  } catch (err: any) {
    // The view already shows them as sent.
    openTools.clear();
    await persistSteered();
    for (const r of unsent) await safeEmit(() => cb.onMessage?.(r));
    if (aborted) return { text, toolCalls, usage, stop: 'aborted' };
    throw new Error(`acp runner: ${err?.message ?? String(err)}`);
  } finally {
    opts.signal?.removeEventListener('abort', killNow);
    releaseAcpAgent(poolKey, handle);
  }
}
