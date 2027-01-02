import { CodedError, codedError, codedMessage, codedNote, type Coded } from '../../lib/coded.js';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { watch, existsSync, mkdirSync } from 'node:fs';
import { Hono } from 'hono';
import { applyApiListener, registerApiAccess, type ApiListenerOptions } from './api_access.js';
import { guardWebFetch, upgradeRefusal } from './origin_guard.js';
import { registerOpenApi } from './openapi.js';
import { registerOrchestrator, startOrchestrator } from './orchestrator.js';
import { keepMissingProjects } from './save_config.js';
import { stream } from 'hono/streaming';
import { serve } from '@hono/node-server';
import { WebSocketServer, WebSocket } from 'ws';

import * as harness from '../../harness/index.js';
import { getDb, Task, getTaskById, saveTask, createTask, addTaskMessage, deleteTask, deleteTaskSessions, runQuery, tryNormalizeChecklistStatus, buildChecklist } from '../../store/db.js';
import { discardWorktree, syncProjectRepo, projectRepoStatus, managedRepoDir, isGitRepo } from '../../lib/task_git.js';
import { releaseTaskEnv } from './scheduler/task_teardown.js';
import { validateRepositoryUrl } from '../../lib/repo_url.js';
import { parseProjectFile, projectFileFromConfig, readOriginRemote, readProjectFile, sameProjectFile, writeProjectFile } from '../../lib/project_file.js';
import type { ProjectFileSettings, ProjectInspect } from 'caretaker-types';
import { validateProjectSlug, validateProjectIds } from '../../lib/project_slug.js';
import { runningTasks, syncingProjects } from './scheduler/locks.js';
import { registerTaskBridge, setTaskBridgeUrl, subAgentExec } from './mcp_bridge.js';
import {
  loadAgents,
  loadConfig,
  dataDir,
  saveAgents,
  saveConfig,
  loadPlugins,
  loadMcpServers,
  saveMcpServers,
  loadUiState,
  saveUiState,
  setSessionPinned,
} from '../../store/json.js';
import {
  createSource,
  deleteSource,
  patchSource,
  refreshSource,
  setPluginExtensions,
} from '../../plugins/source_manager.js';
import {
  createMcpServer,
  deleteMcpServer,
  listMcpServerTools,
  patchMcpServer,
  readOAuthBlob,
} from '../../mcp/server_manager.js';
import { authenticateMcpServer, revokeMcpAuth } from '../../mcp/oauth.js';

import {
  readSession,
  computeContextUsage,
  contextUsage,
  type ContextUsage,
  createSession,
  appendMessage,
  saveAttachment,
  attachmentsDir,
  type MessageRecord,
  type SessionMetaRecord,
} from '../../session/index.js';
import { setUnread } from './unread_chats.js';
import { setSessionArchived, updateSessionCoordinator, updateSessionPluginChoices, updateSessionReasoning, userMessage } from '../../session/store.js';

import { sessionRunScope } from './session_scope.js';
import { listChats } from './chat_list.js';
import { searchMessages } from '../../session/search.js';
import { sessionDir } from '../../session/folders.js';
import { stat } from 'node:fs/promises';
import { pageInLanguage, pageInTheme } from './page_language.js';
import { startFollowingRequests } from './request_watch.js';
import { onOpenTasks, readTask, startOpenTasks } from './open_tasks.js';
import { chatContainer, removeChatContainer, worktreeOrigin, startChatContainers, stopChatContainers } from './chat_container.js';
import { registerChatMerge } from './chat_merge.js';
import { WORKTREE_POLICY, closeWorktree, enterWorktree, openWorktree, registerChatWorktrees, removeLostWorktrees, worktreeNote, worktreeSettled } from './chat_worktree.js';
import { applyRetention, removeChat, startRetention, stopRetention } from './chat_retention.js';
import { registerPush, startPushNotices, stopPushNotices } from './push.js';
import { LiveChat, chatMarks, chatRunning, chatsChanged, liveChat, onChatsChange, stopAllChats, type Watcher } from './live_chat.js';
import type { AgentConfig, CaretakerConfig, ProviderConfig, PluginsFile, McpServerConfig, SupervisedCall, WakeEvent } from '../../types.js';
import type { PastCall } from '../../harness/supervisor/supervisor.js';
import { Approvals, CallLog, review } from '../../harness/supervisor/chat.js';
import type { ChatMessage, CompactionEvent, ConfirmDecision, EditorAt, HostToView, PageInstructions, SupervisorDoubt, ViewToHost } from 'webview-ui/bridge';
import { watchCycleStream } from './scheduler/cycle_events.js';
import { startBackgroundScheduler, loadTaskRuns, isRunnableService, runServiceNow } from './scheduler.js';
import { activeServiceRun } from './scheduler/service_runs.js';
import { fsRouter } from './fs.js';
import { resolvePlanningEnabled } from './scheduler/task_roles.js';
import { kickTasks } from './scheduler/task_queue.js';
import { mergeTask, openTaskRequest, sendFeedback, stopTask, taskMergePreview, taskRequestPreview, wakeTask } from './task_actions.js';
import { coordinatorTurn } from './coordinator/turn.js';
import { resolveProjectIdForDir } from '../../lib/project_resolve.js';
import {
  registerVoiceProxy,
  voiceClientConfig,
  fetchVoiceCatalog,
  formKeyFor,
  KEY_WITHHELD_HINT,
} from './voice_proxy.js';
import { registerVoiceBackend, maybeAutoStartBackend } from './voice_backend.js';
import { registerVoiceBuiltin } from './voice_builtin.js';
import { onPluginToolCall, pluginTools } from '../../plugins/extension_tools.js';
import { pluginInstructionsBlock } from '../../plugins/extension_instructions.js';
import { onCanvasChange, sessionCanvases } from '../../canvas/store.js';
import { CANVAS_POLICY } from '../../canvas/tools.js';
import { TERMINAL_POLICY } from '../../terminal/tools.js';
import {
  closeAllTerminals,
  closeSessionTerminals,
  closeTerminal,
  drawn,
  onTerminalsChange,
  resizeTerminal,
  runningIn,
  sessionTerminals,
  terminalsUnavailable,
  typeInTerminal,
  unwatchTerminal,
  watchTerminal,
} from '../../terminal/terminals.js';
import { openChatTerminal } from './chat_terminal.js';
import { registerCanvases } from './canvas_page.js';
import { canvasGroup, ownToolsTurn, terminalGroup, wakeGroup, worktreeGroup, type OwnTools } from './own_tools.js';
import { WAKE_POLICY, cancelWake, onWakesChange, pendingWakes, startWakes, userWrote, wakeText, type Prepare } from './wakes.js';
import { externalExtras, isExternalRunner, pluginTurnExtras } from './plugin_turn.js';
import { servedAnswers } from './served_answers.js';
import { addNote, editedNote, openFileNote, registerChatFiles } from './chat_files.js';
import { appPageCsp, listPluginPages, registerPluginUi } from './plugin_ui.js';
import { rememberPluginChoice, startingPluginChoices } from './plugin_choices.js';
import { registerUpdate } from './update_routes.js';
import { fetchAcpRegistry, installAcpAgent } from '../../acp/index.js';


// Resolve Webview static files path.
// Published npm package ships the assets under dist/webview (see scripts/copy-webview.mjs);
// in the monorepo dev tree they live in the sibling webview-ui package.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const bundledWebviewDist = path.resolve(__dirname, '../../webview');
const devWebviewDist = path.resolve(__dirname, '../../../../webview-ui/dist');
const webviewDistPath = fs.existsSync(bundledWebviewDist) ? bundledWebviewDist : devWebviewDist;

/** Session record → webview chat message. Shared by the chat and cycle loaders. */
function toChatMessage(m: MessageRecord): ChatMessage {
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    parts: m.parts,
    toolCallId: m.toolCallId,
    ...(m.model ? { model: m.model } : {}),
    ...(m.recap ? { recap: true as const } : {}),
    ...(m.wake ? { wake: m.wake } : {}),
    ...(m.supervised ? { supervised: m.supervised } : {}),
    ...(m.compaction ? { compaction: m.compaction } : {}),
    createdAt: m.createdAt,
  };
}

/** Whether a supervisor answers for the agent now, as set on disk. */
async function isSupervised(agent: AgentConfig, provider: ProviderConfig): Promise<boolean> {
  try {
    const [config, agents] = await Promise.all([loadConfig(), loadAgents()]);
    return harness.supervisorOn(config, agents.find((a) => a.id === agent.id) ?? agent, provider);
  } catch {
    return false;
  }
}

/** The selector next to the message box; absent where nobody can supervise. */
function supervisorChoice(config: CaretakerConfig, agent: AgentConfig): { supervisor?: boolean } {
  const provider = config.providers.find((p) => p.name === agent.provider);
  return harness.canBeSupervised(provider) ? { supervisor: harness.supervisorOn(config, agent, provider) } : {};
}

/** How full the context is, with when it is compacted. */
export type MeteredUsage = ContextUsage & { compaction?: harness.CompactionStatus };

async function metered(usage: ContextUsage | null, agent: AgentConfig, provider: ProviderConfig | null): Promise<MeteredUsage | null> {
  if (!usage) return null;
  const status = await harness.compactionStatus(agent, provider, usage.contextWindow);
  return { ...usage, compaction: status.mode === 'agent' ? status : { ...status, now: true } };
}

export interface ChatCallbacks {
  onModel?: (model: string) => void;
  /** The conversation as it is before the message is added to it. */
  onHistory?: (messages: ChatMessage[]) => void;
  onChunk: (text: string) => void;
  onThinking: (text: string) => void;
  /** The model began writing a call to this tool. */
  onToolDraft?: harness.RunCallbacks['onToolDraft'];
  onToolCall: (id: string, name: string, args: unknown) => void;
  onToolResult: (id: string, content: string) => void;
  /** `supervisor`: why it did not decide by itself. */
  askConfirm: (id: string, toolName: string, args: unknown, supervisor?: SupervisorDoubt) => Promise<ConfirmDecision>;
  /** The supervisor is judging a call to this tool; null when it has done. */
  onSupervising?: (tool: string | null) => void;
  /** It approved, in the user's place, the call `id` or one made inside it. */
  onSupervised?: (id: string, approval: SupervisedCall) => void;
  /** `by`: what the view translates it by. */
  onError: (message: string, by?: Coded) => void;
  onDone: () => void;
  /** The conversation's worktree is being made ready: the command under way,
   *  '' while git works, null when it is over. */
  onPreparing?: (command: string | null) => void;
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

/** One message from the view, with what applies to a run it starts. */
interface TurnInput extends harness.ChatInput {
  voice?: boolean;
  plugins?: { choices?: Record<string, string>; instructions?: PageInstructions[] };
  /** Of a new conversation: a saved one says it itself. */
  reasoning?: string;
  coordinator?: boolean;
  worktree?: boolean;
  /** What the user has open beside the chat. */
  editor?: EditorAt;
  /** Written by caretaker, always alone. */
  wake?: WakeEvent[];
  /** No message: only compact the conversation, always alone. */
  compact?: { focus?: string };
}

const idsOf = (batch: TurnInput[]): string[] => batch.flatMap((i) => i.id ?? []);

/** Never run somewhere else because the conversation's folder is gone. */
async function requireFolder(dir: string): Promise<void> {
  if (!dir || (await stat(dir).then((s) => s.isDirectory(), () => false))) return;
  throw new CodedError('error.chatFolderGone', undefined, ` ${dir}`);
}

export class WebSessionController {
  private metaRecord: SessionMetaRecord | null = null;
  private history: MessageRecord[] = [];
  private inflight: AbortController | null = null;
  private readonly confirmGate: harness.ConfirmGateState;
  private readonly sessionId?: string;
  private readonly queue: harness.MessageQueue<TurnInput>;
  /** What is queued is for the next turn, not for the one that is running. */
  private queueHeld = false;

  constructor(
    private readonly opts: {
      agent: AgentConfig;
      provider: ProviderConfig;
      /** Still being resolved when the agent's MCP servers are connecting. */
      tools: harness.Tool[] | Promise<harness.Tool[]>;
      /** Where a new conversation works, '' for no folder. A saved one says it itself. */
      workingDir: string;
      sessionId?: string;
    },
  ) {
    this.confirmGate = new harness.ConfirmGateState(opts.provider.type, opts.agent.confirmTools);
    this.sessionId = opts.sessionId;
    this.queue = new harness.MessageQueue(opts.provider);
  }

  async getContextUsage(): Promise<MeteredUsage | null> {
    const { agent, provider } = this.opts;
    return metered(await computeContextUsage(this.history, agent.model, provider), agent, provider);
  }

  /** Run a turn. While one is running, a message with a `queueId` waits for
   *  it: it joins the run at its next step, or starts another as soon as it ends. */
  async start(
    prompt: string,
    cb: ChatCallbacks,
    attachments?: Array<{ name: string; mime: string; base64: string }>,
    voice?: boolean,
    plugins: TurnInput['plugins'] = {},
    queueId?: string,
    reasoning?: string,
    coordinator?: boolean,
    worktree?: boolean,
    editor?: EditorAt,
  ): Promise<void> {
    const input: TurnInput = { id: queueId, text: prompt, attachments, voice, plugins, reasoning, coordinator, worktree, editor };
    if (this.inflight) {
      if (queueId) this.queue.add(input);
      else cb.onError('A turn is already in progress.');
      return;
    }
    await this.runFrom(input, cb);
  }

  /** A turn that begins by itself, in a saved conversation with no run on. */
  async wake(events: WakeEvent[], cb: ChatCallbacks): Promise<void> {
    await this.runFrom({ text: '', wake: events }, cb);
  }

  /** Compact a saved conversation with no run on, because the user asks for it. */
  async compact(focus: string | undefined, cb: ChatCallbacks): Promise<void> {
    await this.runFrom({ text: '', compact: { focus } }, cb);
  }

  private async runFrom(input: TurnInput, cb: ChatCallbacks): Promise<void> {
    let batch = [input];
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
      else cb.onError(err instanceof Error ? err.message : String(err), err instanceof CodedError ? err.by : undefined);
      // A batch that did reach the model is no longer in the view's queue.
      const returned = idsOf([...batch, ...this.queue.drain()]);
      if (returned.length > 0) cb.onQueueReturned?.(returned);
    } finally {
      this.inflight = null;
    }
  }

  private async runTurn(batch: TurnInput[], signal: AbortSignal, cb: ChatCallbacks): Promise<void> {
    const { voice, plugins = {} } = batch[batch.length - 1];
    this.queueHeld = false;
    const known = this.metaRecord?.id ?? this.sessionId;
    if (known) await worktreeSettled(known);
    if (!this.metaRecord) {
      if (this.sessionId) {
        const sessionData = await readSession(this.opts.agent.id, this.sessionId);
        this.metaRecord = sessionData.meta;
        this.history = sessionData.messages;
      } else {
        await requireFolder(this.opts.workingDir);
        const { coordinator } = batch[0];
        const projectId = coordinator
          ? resolveProjectIdForDir(this.opts.workingDir, (await loadConfig()).projects ?? [])
          : undefined;
        if (coordinator && !projectId) throw new CodedError('error.coordinatorNoProject');
        const prompt = batch[0].text;
        const title = prompt.length > 50 ? `${prompt.slice(0, 50)}…` : prompt;
        const id = randomUUID();
        // Before the conversation exists: if it cannot be had, nothing has
        // started, and the next attempt asks for it again.
        const opened =
          batch[0].worktree && !coordinator
            ? await openWorktree({
                agent: this.opts.agent,
                sessionId: id,
                title,
                from: this.opts.workingDir,
                signal,
                onStep: (command) => cb.onPreparing?.(command ?? ''),
              }).finally(() => cb.onPreparing?.(null))
            : undefined;
        const metaRec = await createSession({
          id,
          agentId: this.opts.agent.id,
          title,
          workingDir: this.opts.workingDir,
          ...opened,
          pluginChoices: plugins.choices,
          reasoning: batch[0].reasoning,
          ...(coordinator ? { coordinator, projectId } : {}),
        });
        this.metaRecord = metaRec;
        cb.onSessionCreated?.(metaRec.id);
        this.history = [];
      }
    } else {
      // Re-read the latest session_meta every turn: `set_workspace` may have
      // appended a workspace override during the previous turn.
      this.metaRecord = (await readSession(this.opts.agent.id, this.metaRecord.id)).meta;
    }

    const meta = this.metaRecord!;
    cb.onHistory?.(this.history.map(toChatMessage));
    const native = !isExternalRunner(this.opts.provider.type);
    if (batch.some((i) => i.worktree) && native && !meta.worktree && !meta.coordinator) {
      const { workingDir, worktree } = await enterWorktree(this.opts.agent, meta.id, {
        signal,
        onStep: (command) => cb.onPreparing?.(command ?? ''),
      }).finally(() => cb.onPreparing?.(null));
      Object.assign(meta, { workingDir, worktree, leftWorktree: undefined });
    }
    const folder = await sessionDir(meta, this.opts.agent);
    await requireFolder(folder);
    const scope = sessionRunScope(meta, folder || process.cwd());
    /** Where the run is: the agent may move in the middle of it. */
    const place: Parameters<Parameters<typeof worktreeGroup>[2]['onMove']>[0] = {
      workingDir: scope.workingDir,
      worktree: meta.worktree,
      guardedDir: meta.worktree && (await worktreeOrigin(meta.worktree)),
    };

    const prepare = async (inputs: TurnInput[]) => {
      const record = await harness.chatInputRecord(inputs, this.opts.agent, this.opts.provider, (data, ext) => saveAttachment(meta.id, data, ext));
      // An external agent's own command is known by being alone in the message.
      if (native || !record.content.startsWith('/')) addNote(record, openFileNote(inputs.at(-1)?.editor));
      return record;
    };
    const { wake, compact } = batch[0];
    const event = wake && wakeText(wake);
    // Its words are nobody's permission.
    const userMsg = event ? userMessage(event.content, { expanded: event.expanded, ownText: '', wake }) : await prepare(batch);
    // With an external agent's own command it waits for the next time.
    if (native || !userMsg.content.startsWith('/')) addNote(userMsg, editedNote(meta.id));
    const sent = idsOf(batch);
    if (sent.length > 0) cb.onQueueSent?.(sent);
    const priorHistory = [...this.history];
    if (!compact) {
      await appendMessage(meta, userMsg);
      this.history.push(userMsg);
    }

    // What is set to "Ask" goes to the supervisor first, when it is on: its yes
    // counts for that call only, anything else is the usual card.
    const log = new CallLog(this.history, this.opts.provider.type === 'acp');
    const approvals = new Approvals();
    const decide = async (id: string, call: PastCall): Promise<ConfirmDecision> => {
      let ruling;
      try {
        ruling = await review({
          run: { kind: 'chat', tasks: !!meta.coordinator, worktree: place.worktree },
          agent: this.opts.agent,
          provider: this.opts.provider,
          log,
          call,
          workingDir: place.workingDir,
          guardedDir: place.guardedDir,
          signal,
          onStart: () => cb.onSupervising?.(call.name),
        });
      } finally {
        cb.onSupervising?.(null);
      }
      if (signal.aborted) return 'reject';
      if (ruling?.decision === 'allow') {
        const shownAs = log.shownAs(id, call);
        const approval = { tool: call.name, reason: ruling.reason };
        approvals.add(shownAs, approval);
        cb.onSupervised?.(shownAs, approval);
        return 'once';
      }
      const doubt = ruling ? { reason: ruling.reason, ...(ruling.failed ? { failed: ruling.failed } : {}) } : undefined;
      const decision = await cb.askConfirm(id, call.name, call.args, doubt);
      if (decision === 'reject') call.refused = true;
      return decision;
    };
    const supervised = await isSupervised(this.opts.agent, this.opts.provider);

    const fromPlugins = await pluginTurnExtras(this.opts.agent, this.opts.provider.type, meta.id);
    const own = (group: OwnTools, agent = this.opts.agent) =>
      ownToolsTurn(group, agent, this.opts.provider.type, meta.id, this.confirmGate, (id, name, args) => decide(id, log.pending(id, name, args)));
    const canvas = own(canvasGroup(meta.id));
    const terminal = own(terminalGroup(meta.id));
    // Part of how a chat that coordinates works, whatever the agent's list says.
    // With that turned off it keeps both groups: its tasks go on, and an external
    // agent got their servers when its session was opened.
    const moves =
      native && !meta.coordinator
        ? own(
            worktreeGroup(meta.id, this.opts.agent, {
              onStep: (command) => cb.onPreparing?.(command),
              onMove: (to) => {
                Object.assign(place, to);
                if (exec) exec.workdir = to.workingDir;
              },
            }),
          ).tools
        : [];
    const hasTasks = meta.coordinator !== undefined;
    const wakes = own(wakeGroup(meta.id, this.opts.agent.id), hasTasks ? { ...this.opts.agent, allowedTools: [WAKE_POLICY] } : undefined);
    const coordinator = hasTasks
      ? await coordinatorTurn(
          {
            sessionId: meta.id,
            agent: this.opts.agent,
            projectId: meta.projectId ?? '',
            userMessages: () => this.history.flatMap((m) => (m.role === 'user' ? [m.ownText ?? m.content] : [])),
          },
          this.opts.provider.type,
          meta.coordinator,
        )
      : null;
    const take = harness.queuedTaker(this.queue, prepare, (b) => cb.onQueueSent?.(idsOf(b)));
    const servers = { ...fromPlugins.servers, ...canvas.servers, ...terminal.servers, ...wakes.servers, ...coordinator?.servers };
    const external = externalExtras(servers);
    const approved = new Set([...fromPlugins.approved, ...canvas.approved, ...terminal.approved, ...wakes.approved, ...(coordinator?.approved ?? [])]);
    // One with a worktree stays in its project until that is closed.
    const offered = (await this.opts.tools).filter((tool) => !(meta.worktree || meta.leftWorktree) || tool.name !== 'set_workspace');
    const tools = [...offered, ...moves, ...fromPlugins.tools, ...canvas.tools, ...terminal.tools, ...wakes.tools];
    const answers = servedAnswers(meta.id);
    const container = await chatContainer(this.opts.agent, meta.id, scope.workingDir, () => place.worktree);
    const exec = container && { container: container.name, workdir: scope.workingDir };
    const subExec = exec && subAgentExec(exec, 'interactive');
    await harness.run(
      {
        agent: this.opts.agent,
        provider: this.opts.provider,
        tools: coordinator ? coordinator.tools(tools) : tools,
        ...external,
        subAgents: subExec?.limits,
        dockerContainer: container?.name,
        containerSetup: container?.setup,
        acp: { ...external.acp, ...(meta.coordinator ? { mode: 'coordinator' as const } : {}), supervised, ownAnswer: answers.take },
        pluginInstructions: [worktreeNote(meta), coordinator?.instructions, await pluginInstructionsBlock(plugins.instructions ?? [])]
          .filter(Boolean)
          .join('\n\n'),
        prompt: userMsg.expanded ?? userMsg.content,
        typedPrompt: userMsg.content,
        history: priorHistory,
        signal,
        workingDir: scope.workingDir,
        guardedDir: place.guardedDir,
        memoryProjectId: scope.memoryProjectId,
        sessionId: meta.id,
        promptAttachments: userMsg.attachments,
        voiceConversation: voice,
        reasoning: meta.reasoning,
        takeQueued: async () => (this.queueHeld ? null : take()),
        compact,
      },
      {
        onModel: cb.onModel,
        onContext: ({ used, size }) =>
          void metered(contextUsage(used, size || null), this.opts.agent, this.opts.provider).then(cb.onContext),
        onCompaction: cb.onCompaction,
        onChunk: cb.onChunk,
        onThinking: cb.onThinking,
        onToolDraft: cb.onToolDraft,
        onToolCall: (id, name, args) => {
          log.call(id, name, args);
          cb.onToolCall(id, name, args);
        },
        onToolResult: cb.onToolResult,
        confirmTool: async (id, name, args, subAgents) => {
          // Every call of a sub-agent passes here, and only here.
          const call = subAgents?.length ? log.subAgentCall(name, args) : log.pending(id, name, args);
          if (!this.confirmGate.needsAsk(name, subAgents) || approved.has(name)) return 'once';
          const decision = await decide(id, call);
          this.confirmGate.remember(name, decision);
          return decision;
        },
        onMessage: async (record) => {
          const msg = approvals.mark(record);
          if (msg.role === 'user') log.user(msg.content);
          await appendMessage(meta, msg);
          this.history.push(msg);
          if (msg.compaction) cb.onCompaction?.({ state: 'done', info: msg.compaction, note: msg.content });
          if (msg.usage || msg.compaction) void this.getContextUsage().then(cb.onContext);
        },
      },
    ).finally(() => {
      answers.close();
      subExec?.close();
      container?.release();
    });
  }

  /** Take a queued message back. False when it has already been sent. */
  unqueue(id: string): boolean {
    return this.queue.remove(id);
  }

  /** How the agent works has changed: what the user writes now is for the turn
   *  in which that holds. */
  holdQueue(): void {
    this.queueHeld = true;
  }

  /** Stop the run. Returns the ids of the queued messages, which are not sent. */
  abort(): string[] {
    const returned = idsOf(this.queue.drain());
    this.inflight?.abort();
    return returned;
  }
}

/** The controller holds the config it was built with: another one is needed
 *  when that changed on disk. A running turn is never cut. */
function needsController(chat: LiveChat, agent: AgentConfig, provider: ProviderConfig): boolean {
  const fresh = chat.runtime && harness.refreshAgentRuntime(chat.runtime, agent, [provider]);
  return !chat.running && !(fresh?.ok && !fresh.changed);
}

/** What a window does when the user writes, with no window. */
export const prepareWake: Prepare = async (agentId, sessionId) => {
  const [agents, config] = await Promise.all([loadAgents(), loadConfig()]);
  const agent = agents.find((a) => a.id === agentId);
  const provider = config.providers.find((p) => p.name === agent?.provider);
  if (!agent || !provider) return null;
  return (events) => {
    const chat = liveChat(sessionId);
    if (needsController(chat, agent, provider)) {
      const tools = harness.resolveAgentTools(agent, harness.tools);
      // The turn that needs them reports the failure.
      tools.catch(() => {});
      chat.use(new WebSessionController({ agent, provider, tools, workingDir: '', sessionId }), agent, provider);
    }
    void chat.wake(events);
  };
};

/** `after` + `limit` query parameters of the paged list routes, so a list of
 *  any length can be read in bounded responses (an orchestrator caps a result
 *  at 1 MB). Absent = no bound, which keeps the unpaged answer unchanged. */
function parsePaging(after: string | undefined, limit: string | undefined): { after: number; limit: number } | { error: string } {
  const a = after === undefined ? 0 : /^\d+$/.test(after) ? Number(after) : NaN;
  const l = limit === undefined ? Infinity : /^\d+$/.test(limit) ? Number(limit) : NaN;
  if (Number.isNaN(a)) return { error: 'after must be a non-negative integer.' };
  if (Number.isNaN(l) || l < 1 || (l !== Infinity && l > 500)) return { error: 'limit must be an integer between 1 and 500.' };
  return { after: a, limit: l };
}

/** What makes the page an app to install (webview-ui `src/pwa`). At the root,
 *  because a service worker serves only the paths under its own. */
const PWA_FILES = {
  'manifest.webmanifest': 'application/manifest+json',
  'sw.js': 'text/javascript',
  'icon-192.png': 'image/png',
  'icon-512.png': 'image/png',
  'icon-maskable.png': 'image/png',
  'apple-touch-icon.png': 'image/png',
};

export function createApp(apiListener: ApiListenerOptions, fetchImpl?: typeof fetch): Hono {
  const app = new Hono();
  registerApiAccess(app, apiListener);
  registerOpenApi(app);

  app.route('/api/fs', fsRouter);
  registerTaskBridge(app);
  registerVoiceProxy(app);
  registerVoiceBackend(app);
  registerVoiceBuiltin(app);
  registerOrchestrator(app, fetchImpl);
  registerUpdate(app);
  registerCanvases(app);
  registerPush(app);
  registerChatWorktrees(app);
  registerChatMerge(app);
  registerChatFiles(app);
  registerPluginUi(app, path.join(webviewDistPath, 'plugin-runtime'));


  // Pure-Node static serving with absolute path validation and fallback
  app.get('/', async (c) => {
    const { language, theme } = await loadConfig().catch(() => ({ language: undefined, theme: undefined }));
    try {
      const page = fs.readFileSync(path.join(webviewDistPath, 'index.html'), 'utf-8');
      const html = pageInTheme(pageInLanguage(page, language), theme);
      c.header('Content-Security-Policy', appPageCsp(c.req.raw.headers));
      return c.html(html);
    } catch {
      return c.text(
        'Caretaker Web standalone build not found. Did you run "pnpm -F webview-ui build"?',
        500,
      );
    }
  });

  app.get('/standalone.js', (c) => {
    const file = fs.readFileSync(path.join(webviewDistPath, 'standalone.js'));
    c.header('Content-Type', 'application/javascript');
    return c.body(file);
  });

  app.get('/standalone.js.map', (c) => {
    const file = fs.readFileSync(path.join(webviewDistPath, 'standalone.js.map'));
    c.header('Content-Type', 'application/json');
    return c.body(file);
  });

  app.get('/standalone.css', (c) => {
    const file = fs.readFileSync(path.join(webviewDistPath, 'standalone.css'));
    c.header('Content-Type', 'text/css');
    return c.body(file);
  });

  app.get('/standalone.css.map', (c) => {
    const file = fs.readFileSync(path.join(webviewDistPath, 'standalone.css.map'));
    c.header('Content-Type', 'application/json');
    return c.body(file);
  });

  for (const [name, type] of Object.entries(PWA_FILES)) {
    app.get(`/${name}`, (c) => {
      // Asked again every time: the worker is the one file a browser keeps for itself.
      return c.body(fs.readFileSync(path.join(webviewDistPath, 'pwa', name)), 200, { 'content-type': type, 'cache-control': 'no-cache' });
    });
  }

  // The editor of the panel, in pieces: each language is asked for when a file needs it.
  app.get('/editor/:file', (c) => {
    const name = c.req.param('file');
    const full = path.join(webviewDistPath, 'editor', name);
    if (!/^[A-Za-z0-9_-]+\.js$/.test(name) || !fs.existsSync(full)) return c.text('Not found', 404);
    // The names of the pieces change with what is in them; the first one's does not.
    const kept = name === 'editor.js' ? 'no-cache' : 'public, max-age=31536000, immutable';
    return c.body(fs.readFileSync(full), 200, { 'content-type': 'text/javascript', 'cache-control': kept });
  });

  app.get('/vad/:file', (c) => {
    const name = c.req.param('file');
    // Serve only from the flat vad directory; reject any traversal attempt.
    if (!/^[A-Za-z0-9._-]+$/.test(name)) return c.text('Not found', 404);
    const full = path.join(webviewDistPath, 'vad', name);
    if (!fs.existsSync(full)) return c.text('Not found', 404);
    const type = name.endsWith('.wasm')
      ? 'application/wasm'
      : name.endsWith('.onnx')
        ? 'application/octet-stream'
        : name.endsWith('.mjs') || name.endsWith('.js')
          ? 'text/javascript'
          : 'application/octet-stream';
    return c.body(fs.readFileSync(full), 200, { 'content-type': type });
  });


  // Attachments REST endpoint
  app.get('/api/attachments/:sessionId/:id', async (c) => {
    const sessionId = c.req.param('sessionId');
    const id = c.req.param('id');
    try {
      const filePath = path.join(attachmentsDir(sessionId), id);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        return c.text('Attachment not found', 404);
      }
      
      const fileBuffer = fs.readFileSync(filePath);
      const ext = path.extname(id).toLowerCase();
      let contentType = 'application/octet-stream';
      if (ext === '.png') contentType = 'image/png';
      else if (ext === '.jpg' || ext === '.jpeg') contentType = 'image/jpeg';
      else if (ext === '.webp') contentType = 'image/webp';
      else if (ext === '.gif') contentType = 'image/gif';
      else if (ext === '.pdf') contentType = 'application/pdf';
      else if (ext === '.txt') contentType = 'text/plain; charset=utf-8';
      else if (ext === '.json') contentType = 'application/json';
      
      c.header('Content-Type', contentType);
      return c.body(fileBuffer);
    } catch (err) {
      return c.text(`Failed to serve attachment: ${err}`, 500);
    }
  });

  const db = getDb();

  // Projects REST endpoints
  // The sidebar's search inside the messages. An agent's id narrows it.
  app.get('/api/chats/search', async (c) => {
    const agentId = c.req.query('agentId');
    const ids = (await loadAgents()).map((a) => a.id).filter((id) => !agentId || id === agentId);
    return c.json(await searchMessages(ids, c.req.query('q') ?? '', c.req.raw.signal));
  });

  // UI preferences (ui-state.json, see store/json.ts). A key absent from the
  // body is left alone: each part of the UI saves its own key.
  app.get('/api/ui-state', async (c) => c.json(await loadUiState()));
  app.put('/api/ui-state', async (c) => {
    const body = await c.req.json().catch(() => null);
    const id = body?.lastProjectId;
    if (id !== undefined && id !== null && typeof id !== 'string') {
      return c.json({ error: 'lastProjectId must be a string' }, 400);
    }
    const groups = body?.collapsedSessionGroups;
    if (groups !== undefined && !(Array.isArray(groups) && groups.every((g) => typeof g === 'string'))) {
      return c.json({ error: 'collapsedSessionGroups must be an array of strings' }, 400);
    }
    const thinkingOpen = body?.thinkingOpen;
    if (thinkingOpen !== undefined && typeof thinkingOpen !== 'boolean') {
      return c.json({ error: 'thinkingOpen must be a boolean' }, 400);
    }
    const canvasWidth = body?.canvasWidth;
    if (canvasWidth !== undefined && !(typeof canvasWidth === 'number' && canvasWidth > 0 && canvasWidth < 100)) {
      return c.json({ error: 'canvasWidth must be a percentage' }, 400);
    }
    const panelOpen = body?.chatPanelOpen;
    if (panelOpen !== undefined && typeof panelOpen !== 'boolean') {
      return c.json({ error: 'chatPanelOpen must be a boolean' }, 400);
    }
    const tellOpenFile = body?.tellOpenFile;
    if (tellOpenFile !== undefined && typeof tellOpenFile !== 'boolean') {
      return c.json({ error: 'tellOpenFile must be a boolean' }, 400);
    }
    const byProject = body?.groupChatsByProject;
    if (byProject !== undefined && typeof byProject !== 'boolean') {
      return c.json({ error: 'groupChatsByProject must be a boolean' }, 400);
    }
    const order = body?.chatProjectOrder;
    if (order !== undefined && order !== 'recent' && order !== 'name') {
      return c.json({ error: 'chatProjectOrder must be recent or name' }, 400);
    }
    const state = await loadUiState();
    if (byProject !== undefined) state.groupChatsByProject = byProject;
    if (order) state.chatProjectOrder = order;
    if (canvasWidth !== undefined) state.canvasWidth = canvasWidth;
    if (panelOpen !== undefined) state.chatPanelOpen = panelOpen;
    if (tellOpenFile !== undefined) state.tellOpenFile = tellOpenFile;
    if (id) state.lastProjectId = id;
    else if (id !== undefined) delete state.lastProjectId;
    if (groups) state.collapsedSessionGroups = groups;
    if (thinkingOpen !== undefined) state.thinkingOpen = thinkingOpen;
    await saveUiState(state);
    return c.json(state);
  });
  app.post('/api/ui-state/pin', async (c) => {
    const body = await c.req.json().catch(() => null);
    if (typeof body?.agentId !== 'string' || typeof body.sessionId !== 'string' || typeof body.pinned !== 'boolean') {
      return c.json({ error: 'agentId, sessionId and pinned are required' }, 400);
    }
    await setSessionPinned(body.agentId, body.sessionId, body.pinned);
    return c.body(null, 204);
  });

  app.get('/api/projects', async (c) => {
    try {
      const config = await loadConfig();
      return c.json(config.projects || []);
    } catch (err) {
      return c.json([], 200);
    }
  });

  app.post('/api/projects', async (c) => {
    try {
      const body = await c.req.json();
      const { name, description, workingDir, agentId, plannerAgentId, reviewerAgentId, planningEnabled, reviewEnabled, sddEnabled, bootstrapCommands, teardownCommands, maxRunSeconds, dockerImage, repositoryUrl, repositoryToken } = body;
      const repoUrl = typeof repositoryUrl === 'string' ? repositoryUrl.trim() : '';
      const repoUrlError = validateRepositoryUrl(repoUrl);
      if (repoUrlError) {
        return c.json({ error: repoUrlError }, 400);
      }
      const id = String(body.id || '').trim();
      const slugError = validateProjectSlug(id);
      if (slugError) return c.json({ error: slugError }, 400);
      const config = await loadConfig();
      if ((config.projects || []).some((p) => p.id === id)) {
        return c.json({ error: `Project id "${id}" already exists.` }, 400);
      }
      if (!config.projects) {
        config.projects = [];
      }
      const project = {
        id,
        name,
        description: description || '',
        workingDir,
        agentId,
        active: true,
        plannerAgentId: plannerAgentId || null,
        reviewerAgentId: reviewerAgentId || null,
        planningEnabled: typeof planningEnabled === 'boolean' ? planningEnabled : null,
        reviewEnabled: typeof reviewEnabled === 'boolean' ? reviewEnabled : null,
        sddEnabled: typeof sddEnabled === 'boolean' ? sddEnabled : null,
        bootstrapCommands: Array.isArray(bootstrapCommands)
          ? bootstrapCommands.map((c: unknown) => String(c).trim()).filter(Boolean)
          : null,
        teardownCommands: Array.isArray(teardownCommands)
          ? teardownCommands.map((c: unknown) => String(c).trim()).filter(Boolean)
          : null,
        maxRunSeconds: typeof maxRunSeconds === 'number' && maxRunSeconds > 0 ? maxRunSeconds : null,
        dockerImage: typeof dockerImage === 'string' && dockerImage.trim() ? dockerImage.trim() : null,
        repositoryUrl: repoUrl || null,
        repositoryToken:
          repoUrl && typeof repositoryToken === 'string' && repositoryToken.trim()
            ? repositoryToken.trim()
            : null,
      };
      config.projects.push(project);
      await saveConfig(config);
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  app.delete('/api/projects/:id', async (c) => {
    try {
      const id = c.req.param('id');
      if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) return c.json({ error: 'Invalid id' }, 400);
      const config = await loadConfig();
      const project = (config.projects || []).find((p) => p.id === id);
      if (config.projects) {
        config.projects = config.projects.filter((p) => p.id !== id);
        await saveConfig(config);
      }
      // Remove the managed clone; a user-chosen workingDir is never touched.
      const managed = project ? managedRepoDir(project) : null;
      if (managed) await fs.promises.rm(managed, { recursive: true, force: true });
      // Cycle sessions first (they are referenced from the task messages), then
      // task messages, then tasks — avoids orphaned rows.
      const projectTasks = (await runQuery(`SELECT * FROM tasks WHERE projectId = '${id}'`)) as Task[];
      for (const t of projectTasks) await deleteTaskSessions(t.id);
      await runQuery(`DELETE FROM task_messages WHERE taskId IN (SELECT id FROM tasks WHERE projectId = '${id}')`);
      await runQuery(`DELETE FROM tasks WHERE projectId = '${id}'`);
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Clone-or-pull a remote-backed project's repository. Progress streams as
  // ndjson (voice-backend pattern); failures travel in-band as an `error` line
  // so URL/token problems are diagnosable from the UI.
  app.post('/api/projects/:id/sync', async (c) => {
    const id = c.req.param('id');
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) return c.json({ error: 'Invalid id' }, 400);
    const config = await loadConfig();
    const project = (config.projects || []).find((p) => p.id === id);
    if (!project) return c.json({ error: 'not found' }, 404);
    if (!project.repositoryUrl?.trim()) return c.json({ error: 'project has no repository URL' }, 400);
    if (syncingProjects.has(id)) return c.json({ error: 'sync already running' }, 409);
    syncingProjects.add(id);
    c.header('Content-Type', 'application/x-ndjson');
    return stream(c, async (s) => {
      try {
        for await (const p of syncProjectRepo(project)) {
          await s.writeln(JSON.stringify(p));
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await s.writeln(JSON.stringify({ step: 'error', message }));
      } finally {
        syncingProjects.delete(id);
      }
    });
  });

  // Derived repo state — disk + in-flight set at request time, nothing stored.
  app.get('/api/projects/:id/repo-status', async (c) => {
    const id = c.req.param('id');
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) return c.json({ error: 'Invalid id' }, 400);
    const config = await loadConfig();
    const project = (config.projects || []).find((p) => p.id === id);
    if (!project) return c.json({ error: 'not found' }, 404);
    if (!project.repositoryUrl?.trim()) return c.json({ error: 'project has no repository URL' }, 400);
    if (syncingProjects.has(id)) return c.json({ state: 'syncing' });
    return c.json(await projectRepoStatus(project));
  });

  // What a project directory offers the project form: `origin` (normalised to
  // https) and `.caretaker/project.json`. Takes a directory, not an id, because
  // a project being created has none. GUI-internal: not in openapi.ts.
  app.get('/api/projects/inspect', async (c) => {
    const dir = c.req.query('dir') || '';
    if (!path.isAbsolute(dir)) return c.json(codedError('error.dirNotAbsolute'), 400);
    const result: ProjectInspect = {
      remote: await readOriginRemote(dir),
      projectFile: null,
      isRepo: await isGitRepo(dir),
    };
    try {
      result.projectFile = await readProjectFile(dir);
    } catch (err) {
      result.projectFileError = err instanceof Error ? err.message : String(err);
    }
    const projectId = c.req.query('projectId');
    if (projectId && result.projectFile) {
      const project = ((await loadConfig()).projects || []).find((p) => p.id === projectId);
      if (project) result.differs = !sameProjectFile(result.projectFile, projectFileFromConfig(project));
    }
    return c.json(result);
  });

  // Writes `.caretaker/project.json`. The settings come in the body rather than
  // from the stored project: the form saves the config over the WebSocket with
  // no ack, so a read of the stored project could race that save.
  app.post('/api/projects/project-file', async (c) => {
    let body: { dir?: unknown; settings?: unknown };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'invalid JSON body' }, 400);
    }
    const dir = typeof body.dir === 'string' ? body.dir : '';
    if (!path.isAbsolute(dir)) return c.json(codedError('error.dirNotAbsolute'), 400);
    try {
      if (!(await fs.promises.stat(dir)).isDirectory()) throw new Error();
    } catch {
      return c.json(codedError('error.dirMissing'), 400);
    }
    // The file exists to be committed. Writing into a non-repo — notably the
    // empty folder a remote-backed project is about to be cloned into — would
    // make syncProjectRepo refuse the directory.
    if (!(await isGitRepo(dir))) {
      return c.json(codedError('error.dirNotRepo'), 400);
    }
    let settings: ProjectFileSettings;
    try {
      settings = parseProjectFile(JSON.stringify(body.settings ?? {}));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
    try {
      await writeProjectFile(dir, settings);
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  // Tasks REST endpoints
  app.get('/api/projects/:id/tasks', async (c) => {
    const id = c.req.param('id');
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) return c.json({ error: 'Invalid id' }, 400);
    const includeArchived = c.req.query('archived') === 'true';
    const afterRaw = c.req.query('after');
    const limitRaw = c.req.query('limit');
    const paging = parsePaging(afterRaw, limitRaw);
    if ('error' in paging) return c.json({ error: paging.error }, 400);
    try {
      const rows = (await runQuery(`SELECT * FROM tasks WHERE projectId = '${id}'`)) as Task[];
      const filtered = includeArchived ? rows : rows.filter((t) => !t.archived);
      // Unpaged: store order, unchanged for the GUI. Paged: by seq, the cursor
      // (per project, never reused).
      if (afterRaw === undefined && limitRaw === undefined) return c.json(filtered);
      return c.json(
        filtered
          .filter((t) => t.seq > paging.after)
          .sort((a, b) => a.seq - b.seq)
          .slice(0, paging.limit),
      );
    } catch (err) {
      return c.json([], 200);
    }
  });

  // Every project's tasks, for the "All" entry of the Projects screen's filter.
  // GUI-internal, so not in the OpenAPI document (nor in the orchestrator's
  // allowlist, which follows it).
  app.get('/api/tasks', async (c) => {
    try {
      const rows = (await runQuery('SELECT * FROM tasks')) as Task[];
      return c.json(c.req.query('archived') === 'true' ? rows : rows.filter((t) => !t.archived));
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  app.post('/api/projects/:id/tasks', async (c) => {
    const projectId = c.req.param('id');
    if (!/^[a-z0-9][a-z0-9-]*$/.test(projectId)) return c.json({ error: 'Invalid id' }, 400);
    const body = await c.req.json();
    const { title, objective, checklist, startActive, agentId, plannerAgentId, reviewerAgentId, planningEnabled, reviewEnabled, sddEnabled, maxRunSeconds } = body;

    // Validate that the specified agents exist (if provided).
    const idsToValidate = [agentId, plannerAgentId, reviewerAgentId].filter(Boolean) as string[];
    if (idsToValidate.length > 0) {
      const agents = await loadAgents();
      for (const id of idsToValidate) {
        if (!agents.some((a) => a.id === id)) {
          return c.json({ ok: false, ...codedError('error.agentNotFound', { id }) }, 400);
        }
      }
    }

    // Items may arrive already ticked; one without a status starts pending.
    const built = buildChecklist(checklist ?? [], 'pending');
    if ('error' in built) return c.json({ ok: false, error: built.error }, 400);

    const config = await loadConfig();
    const project = (config.projects || []).find((p) => p.id === projectId);
    const taskPlanning = typeof planningEnabled === 'boolean' ? planningEnabled : null;
    const startStatus = startActive
      ? (resolvePlanningEnabled({ planningEnabled: taskPlanning }, project) ? 'planning' : 'active')
      : 'draft';

    const task = await createTask({
      projectId,
      title,
      objective,
      checklist: built.checklist,
      status: startStatus,
      blockedReason: null,
      noProgressCount: 0,
      maxNoProgress: 5,
      lockedAt: null,
      agentId: agentId || null,
      plannerAgentId: plannerAgentId || null,
      reviewerAgentId: reviewerAgentId || null,
      planningEnabled: taskPlanning,
      reviewEnabled: typeof reviewEnabled === 'boolean' ? reviewEnabled : null,
      sddEnabled: typeof sddEnabled === 'boolean' ? sddEnabled : null,
      maxRunSeconds: typeof maxRunSeconds === 'number' && maxRunSeconds > 0 ? maxRunSeconds : null,
    });
    return c.json({ ok: true, task });
  });

  app.get('/api/tasks/:id/messages', async (c) => {
    const taskId = c.req.param('id');
    // Paging, so a thread of any length can be read in bounded responses (an
    // orchestrator caps a response at 1 MB): `after` is a message id, `limit`
    // 1..500. Ids are the store's max+1 under a serialized writer, so a new
    // message always sorts after every message already in its thread.
    const paging = parsePaging(c.req.query('after'), c.req.query('limit'));
    if ('error' in paging) return c.json({ error: paging.error }, 400);
    const { after, limit } = paging;
    if (!/^[a-z0-9][a-z0-9-]*$/.test(taskId)) return c.json([], 200);
    try {
      const rows = (await runQuery(`SELECT * FROM task_messages WHERE taskId = '${taskId}'`)) as any[];
      // By id, not createdAt: ids follow insertion order, and createdAt ties.
      rows.sort((a, b) => a.id - b.id);
      return c.json(rows.filter((m) => m.id > after).slice(0, limit));
    } catch (err) {
      return c.json([], 200);
    }
  });

  app.post('/api/tasks/:id/messages', async (c) => {
    const taskId = c.req.param('id');
    const body = await c.req.json();
    const { content } = body;

    await addTaskMessage({
      taskId,
      role: 'user',
      messageType: 'chat',
      content,
    });

    // Wake up/unpause/unblock the task so it runs on next scheduler tick
    const task = await getTaskById(taskId);
    if (task) await wakeTask(task);

    return c.json({ ok: true });
  });

  app.post('/api/tasks/:id/status', async (c) => {
    const taskId = c.req.param('id');
    const body = await c.req.json();
    const { status } = body;

    const task = await getTaskById(taskId);
    if (task) {
      if (status === 'active') await wakeTask(task);
      else await stopTask(task, status);
    }

    return c.json({ ok: true });
  });

  // GUI-internal, not in openapi.ts: merging is for the user, who sees what
  // would be merged and sends it back with the yes.
  const mergeRefused = (err: unknown) =>
    err instanceof CodedError ? { error: err.message, ...err.by } : { error: err instanceof Error ? err.message : String(err) };
  app.get('/api/tasks/:id/merge', async (c) => {
    const task = await getTaskById(c.req.param('id'));
    if (!task) return c.json({ error: 'not found' }, 404);
    try {
      const { project: _, ...preview } = await taskMergePreview(task);
      return c.json(preview);
    } catch (err) {
      return c.json(mergeRefused(err), 409);
    }
  });
  app.post('/api/tasks/:id/merge', async (c) => {
    const task = await getTaskById(c.req.param('id'));
    if (!task) return c.json({ error: 'not found' }, 404);
    const body = (await c.req.json().catch(() => null)) as { into?: unknown; commit?: unknown } | null;
    if (typeof body?.into !== 'string' || typeof body.commit !== 'string') return c.json({ error: 'into and commit are required' }, 400);
    try {
      await mergeTask(task, { into: body.into, commit: body.commit });
      return c.json({ ok: true });
    } catch (err) {
      return c.json(mergeRefused(err), 409);
    }
  });

  // The same for a pull or merge request on the project's remote; null when it has none.
  app.get('/api/tasks/:id/request', async (c) => {
    const task = await getTaskById(c.req.param('id'));
    if (!task) return c.json({ error: 'not found' }, 404);
    try {
      return c.json({ preview: await taskRequestPreview(task) });
    } catch (err) {
      return c.json(mergeRefused(err), 409);
    }
  });
  app.post('/api/tasks/:id/request', async (c) => {
    const task = await getTaskById(c.req.param('id'));
    if (!task) return c.json({ error: 'not found' }, 404);
    const { base, commit, title, body } = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    if (typeof base !== 'string' || typeof commit !== 'string' || typeof title !== 'string' || !title.trim() || typeof body !== 'string') {
      return c.json({ error: 'base, commit, title and body are required' }, 400);
    }
    try {
      return c.json(await openTaskRequest(task, { base, commit }, { title: title.trim(), body }));
    } catch (err) {
      return c.json(mergeRefused(err), 409);
    }
  });

  app.post('/api/tasks/:id/request/feedback', async (c) => {
    const task = await getTaskById(c.req.param('id'));
    if (!task) return c.json({ error: 'not found' }, 404);
    try {
      kickTasks((await sendFeedback(task)).id);
      return c.json({ ok: true });
    } catch (err) {
      return c.json(mergeRefused(err), 409);
    }
  });

  app.post('/api/tasks/:id/discard-worktree', async (c) => {
    const taskId = c.req.param('id');
    const task = await getTaskById(taskId);
    if (!task) return c.json({ ok: false, error: 'not found' }, 404);
    if (!task.worktreePath) return c.json({ ok: false, error: 'no worktree' }, 400);

    // Same guard as delete: a manual discard racing a heartbeat cycle would rip
    // the worktree out from under the running agent — and the critical section
    // now includes a network push.
    if (task.lockedAt || runningTasks.has(`task_db_${taskId}`)) {
      return c.json({ ok: false, ...codedError('error.taskRunning') }, 409);
    }

    const config = await loadConfig();
    const project = (config.projects || []).find((p) => p.id === task.projectId);
    const repoUrl = project?.repositoryUrl?.trim();
    try {
      await discardWorktree(
        task.worktreePath,
        task.title,
        repoUrl && task.branch
          ? { branch: task.branch, url: repoUrl, token: project?.repositoryToken }
          : undefined,
        // Teardown + container removal run after the push, before the worktree
        // goes: an aborted discard keeps the resources with the worktree.
        () => releaseTaskEnv(task, project),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // The hook may have cleared dockerContainer before the failure — persist
      // whatever state the task is now in.
      await saveTask(task);
      return c.json({ ok: false, ...codedError('error.discardAborted', undefined, ` ${message}`) }, 500);
    }
    task.worktreePath = null;
    task.updatedAt = new Date().toISOString();
    await saveTask(task);

    return c.json({ ok: true, branch: task.branch });
  });

  app.post('/api/tasks/:id/archive', async (c) => {
    const taskId = c.req.param('id');
    const task = await getTaskById(taskId);
    if (!task) return c.json({ ok: false, error: 'not found' }, 404);

    task.archived = true;
    if (task.status === 'active' || task.status === 'reviewing') {
      task.status = 'paused';
    }
    task.updatedAt = new Date().toISOString();
    await saveTask(task);

    await addTaskMessage({
      taskId,
      role: 'assistant',
      messageType: 'system',
      ...codedNote('task.archived'),
    });

    return c.json({ ok: true });
  });

  app.post('/api/tasks/:id/unarchive', async (c) => {
    const taskId = c.req.param('id');
    const task = await getTaskById(taskId);
    if (!task) return c.json({ ok: false, error: 'not found' }, 404);

    task.archived = false;
    task.updatedAt = new Date().toISOString();
    await saveTask(task);

    await addTaskMessage({
      taskId,
      role: 'assistant',
      messageType: 'system',
      ...codedNote('task.unarchived'),
    });

    return c.json({ ok: true });
  });

  app.delete('/api/tasks/:id', async (c) => {
    const taskId = c.req.param('id');
    const task = await getTaskById(taskId);
    if (!task) return c.json({ ok: false, error: 'not found' }, 404);

    // Guard against deleting a task that is currently being processed by the
    // scheduler heartbeat. Deleting mid-run would cause the heartbeat's
    // finally block to resurrect the task as a zombie via saveTask.
    const lockKey = `task_db_${taskId}`;
    if (task.lockedAt || runningTasks.has(lockKey)) {
      return c.json({ ok: false, ...codedError('error.taskRunning') }, 409);
    }

    // Release the task's environment before deleting its record: teardown
    // commands (project teardownCommands) then container removal. The message
    // a teardown failure would write is deleted with the task below, so the
    // console log is the record there.
    const config = await loadConfig();
    const project = (config.projects || []).find((p) => p.id === task.projectId);
    await releaseTaskEnv(task, project);
    if (task.worktreePath) {
      const repoUrl = project?.repositoryUrl?.trim();
      const push =
        repoUrl && task.branch
          ? { branch: task.branch, url: repoUrl, token: project?.repositoryToken }
          : undefined;
      try {
        // No beforeRemove hook here: teardown already ran above, so the
        // retry-without-push below cannot run it twice.
        await discardWorktree(task.worktreePath, task.title, push);
      } catch {
        // The user is deleting the task, so a failed push must not block it —
        // but it must not leave the worktree on disk with no task row pointing
        // at it either. Retry without the push; the branch survives locally.
        try {
          await discardWorktree(task.worktreePath, task.title);
        } catch {
          // Best-effort: proceed with deletion even if cleanup fails.
        }
      }
    }

    await deleteTask(taskId);
    return c.json({ ok: true });
  });

  app.post('/api/tasks/:id/checklist-item', async (c) => {
    const taskId = c.req.param('id');
    const body = await c.req.json();
    const { itemId, status: statusInput } = body;

    const status = tryNormalizeChecklistStatus(statusInput);
    if (!status) {
      return c.json({ ok: false, error: `Invalid status "${statusInput}"` }, 400);
    }

    const task = await getTaskById(taskId);
    if (task) {
      task.checklist = (task.checklist || []).map((item) =>
        item.id === itemId ? { ...item, status } : item,
      );
      task.updatedAt = new Date().toISOString();
      await saveTask(task);
    }

    return c.json({ ok: true });
  });

  // Replace the whole checklist — same semantics as mcp__task__task_update_checklist:
  // items with an id keep it, the others get a new one, order follows the array.
  app.put('/api/tasks/:id/checklist', async (c) => {
    const taskId = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const built = buildChecklist(body?.checklist);
    if ('error' in built) return c.json({ ok: false, error: built.error }, 400);

    const task = await getTaskById(taskId);
    if (!task) return c.json({ ok: false, error: `Task ${taskId} not found` }, 404);
    task.checklist = built.checklist;
    task.updatedAt = new Date().toISOString();
    await saveTask(task);
    return c.json({ ok: true, checklist: task.checklist });
  });

  app.patch('/api/tasks/:id/agent', async (c) => {
    const taskId = c.req.param('id');
    const body = await c.req.json();
    const { agentId, role } = body;

    const task = await getTaskById(taskId);
    if (!task) return c.json({ ok: false, error: 'not found' }, 404);

    // Guard against reassigning a task that is currently running.
    const lockKey = `task_db_${taskId}`;
    if (task.lockedAt || runningTasks.has(lockKey)) {
      return c.json({ ok: false, ...codedError('error.taskRunning') }, 409);
    }

    // Validate that the specified agent exists (if provided and non-null).
    if (agentId) {
      const agents = await loadAgents();
      if (!agents.some((a) => a.id === agentId)) {
        return c.json({ ok: false, ...codedError('error.agentNotFound', { id: agentId }) }, 400);
      }
    }

    const targetRole = role === 'planner' || role === 'reviewer' ? role : 'developer';
    if (targetRole === 'planner') task.plannerAgentId = agentId || null;
    else if (targetRole === 'reviewer') task.reviewerAgentId = agentId || null;
    else task.agentId = agentId || null;

    task.updatedAt = new Date().toISOString();
    await saveTask(task);

    return c.json({ ok: true, role: targetRole, agentId: agentId || null });
  });

  app.patch('/api/tasks/:id/flags', async (c) => {
    const taskId = c.req.param('id');
    const body = await c.req.json();

    const task = await getTaskById(taskId);
    if (!task) return c.json({ ok: false, error: 'not found' }, 404);

    if ('planningEnabled' in body) {
      task.planningEnabled = typeof body.planningEnabled === 'boolean' ? body.planningEnabled : null;
    }
    if ('reviewEnabled' in body) {
      task.reviewEnabled = typeof body.reviewEnabled === 'boolean' ? body.reviewEnabled : null;
    }
    if ('sddEnabled' in body) {
      task.sddEnabled = typeof body.sddEnabled === 'boolean' ? body.sddEnabled : null;
    }
    if ('maxRunSeconds' in body) {
      task.maxRunSeconds = typeof body.maxRunSeconds === 'number' && body.maxRunSeconds > 0 ? body.maxRunSeconds : null;
    }
    task.updatedAt = new Date().toISOString();
    await saveTask(task);

    return c.json({
      ok: true,
      planningEnabled: task.planningEnabled ?? null,
      reviewEnabled: task.reviewEnabled ?? null,
      sddEnabled: task.sddEnabled ?? null,
      maxRunSeconds: task.maxRunSeconds ?? null,
    });
  });

  // Rewrite a task's title/objective. Absent key = leave unchanged. No running
  // guard (unlike …/agent): the objective is read at the start of each cycle, so
  // an edit simply lands on the next one — no reason to force a pause for a typo.
  app.patch('/api/tasks/:id', async (c) => {
    const taskId = c.req.param('id');
    const body = await c.req.json();

    const hasTitle = 'title' in body;
    const hasObjective = 'objective' in body;
    if (!hasTitle && !hasObjective) {
      return c.json({ ok: false, error: 'Nothing to update: pass title, objective, or both.' }, 400);
    }
    if (hasTitle && typeof body.title !== 'string') {
      return c.json({ ok: false, error: 'title must be a string.' }, 400);
    }
    if (hasObjective && typeof body.objective !== 'string') {
      return c.json({ ok: false, error: 'objective must be a string.' }, 400);
    }
    const title = hasTitle ? body.title.trim() : null;
    if (hasTitle && !title) {
      return c.json({ ok: false, ...codedError('error.emptyTitle') }, 400);
    }

    const task = await getTaskById(taskId);
    if (!task) return c.json({ ok: false, error: 'not found' }, 404);

    // Capture old values for the audit trail — the objective is what the
    // review gate grades against, so a silent rewrite would move the
    // goalposts with no trace. The system message is human-visible only
    // (not replayed into agent history — same rationale as the tool path).
    const oldTitle = task.title;
    const oldObjective = task.objective;

    if (title !== null) task.title = title;
    if (hasObjective) task.objective = body.objective.trim();
    task.updatedAt = new Date().toISOString();
    await saveTask(task);

    const changes: string[] = [];
    if (title !== null && title !== oldTitle) {
      changes.push(`Title:\n  ${oldTitle}\n  →\n  ${task.title}`);
    }
    if (hasObjective && task.objective !== oldObjective) {
      changes.push(`Objective:\n  ${oldObjective || '(empty)'}\n  →\n  ${task.objective || '(empty)'}`);
    }
    if (changes.length > 0) {
      await addTaskMessage({
        taskId,
        role: 'assistant',
        messageType: 'system',
        ...codedNote('task.edited', undefined, `\n\n${changes.join('\n\n')}`),
        agentId: null,
      });
    }

    return c.json({ ok: true, title: task.title, objective: task.objective });
  });

  return app;
}

export async function startServer(
  port: number,
  host: string,
  api: { port?: number; host?: string } = {},
  allowedHosts: string[] = [],
  /** Only the GUI, to configure caretaker from an editor (cli/acp/setup.ts). Another
   *  caretaker may be running on the same data, so nothing that works in the
   *  background starts here. `onDone` is called by the page's Done button. */
  setup?: { onDone: () => void },
): Promise<{ connections: () => number; close: () => void }> {
  // Token-authenticated listener for clients outside the browser (api_access.ts).
  const apiListener = { webPort: port, host: api.host ?? host, portOverride: api.port };
  const app = createApp(apiListener);
  if (setup) {
    app.post('/api/setup/done', (c) => {
      setup.onDone();
      return c.json({ ok: true });
    });
  }

  // No authentication here: other web sites are kept out by origin (origin_guard.ts).
  const nodeServer = serve({
    fetch: guardWebFetch(app.fetch, allowedHosts),
    port,
    hostname: host,
  });

  if (!setup) {
    // Fire-and-forget: a busy API port is reported in the settings, never fatal.
    void applyApiListener(app, apiListener);

    const bridgeHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
    setTaskBridgeUrl(`http://${bridgeHost}:${port}/api/mcp/task`);
  }

  const wss = new WebSocketServer({ noServer: true });

  nodeServer.on('upgrade', (request, socket, head) => {
    const { pathname } = new URL(request.url || '', `http://${host}:${port}`);
    if (pathname === '/api/ws') {
      const refusal = upgradeRefusal(request.headers, allowedHosts);
      if (refusal) {
        console.warn(`[web] WebSocket refused: ${refusal}`);
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  if (!setup) {
    console.log(`\n🚀 Caretaker Server running at http://${host}:${port}\n`);

    // Start the background scheduler trigger daemon
    startBackgroundScheduler();
    startOpenTasks();
    startFollowingRequests();
    startPushNotices();
    startWakes({ running: chatRunning, prepare: prepareWake }, chatsChanged);
    startRetention();
    startChatContainers();
    void removeLostWorktrees();
    startOrchestrator(app);

    // Opt-in: start the managed local speech backend if configured to. Never
    // awaited — a first run pulls 2.08 GB and must not hang server boot.
    maybeAutoStartBackend();
  }

  // A phone that goes to sleep does not say so, and its window would go on
  // counting as one the user is looking at.
  const silent = new WeakSet<WebSocket>();
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (silent.has(ws)) ws.terminate();
      else {
        silent.add(ws);
        ws.ping();
      }
    }
  }, 30_000);
  heartbeat.unref();

  wss.on('connection', async (ws: WebSocket) => {
    ws.on('pong', () => silent.delete(ws));
    // The open conversation. Its run is not this window's: see live_chat.ts.
    let chat = new LiveChat();
    let looking = false;
    const follow: Watcher = (msg) => {
      if (msg.type === 'sessionCreated') currentSessionId = msg.sessionId;
      post(msg);
    };
    chat.join(follow);
    let currentAgent: AgentConfig | null = null;
    let currentProvider: ProviderConfig | null = null;
    let currentTools: Promise<harness.Tool[]> | null = null;
    // Of the conversation not yet started; undefined is the agent's own.
    let newFolder: string | undefined;
    let currentSessionId: string | null = null;
    // Chosen for the conversation not yet started; a saved one has its own.
    let newReasoning: string | undefined;
    let newCoordinator = false;
    let newWorktree = false;
    /** A message sent right after a change of it must find it saved. */
    let modeSaved: Promise<void> = Promise.resolve();
    let agents: AgentConfig[] = [];
    let providers: ProviderConfig[] = [];
    // The plugins' menus: what the open session has chosen, or a new one will.
    let pluginChoices: Record<string, string> = {};
    const setPluginChoices = (choices: Record<string, string>) => {
      pluginChoices = choices;
      post({ type: 'pluginChoices', choices });
    };
    const resetPluginChoices = async () => setPluginChoices(await startingPluginChoices(currentAgent?.id));
    const stopPluginToolCalls = onPluginToolCall((call) => {
      if (call.sessionId === currentSessionId) post({ type: 'pluginToolCall', page: call.page, tool: call.tool, args: call.args });
    });
    // The open conversation's canvases, whoever changes them.
    let canvasesSent: Promise<void> = Promise.resolve();
    // One at a time, or an older list could arrive last.
    const sendCanvases = (show?: string): Promise<void> => {
      canvasesSent = canvasesSent.then(async () => {
        const sessionId = currentSessionId;
        const canvases = sessionId ? await sessionCanvases(sessionId) : [];
        if (sessionId === currentSessionId) post({ type: 'canvasesLoaded', canvases, show });
      });
      return canvasesSent;
    };
    const stopCanvasChanges = onCanvasChange(({ sessionId, show }) => {
      post({ type: 'canvasesChanged' });
      if (sessionId && sessionId === currentSessionId) void sendCanvases(show);
    });
    // The open conversation's terminals, and those this window shows.
    const sendTerminals = async () => {
      const error = await terminalsUnavailable();
      const unavailable = error ? { unavailable: { message: error.message, ...error.by } } : {};
      post({ type: 'terminalsLoaded', terminals: currentSessionId ? sessionTerminals(currentSessionId) : [], ...unavailable });
    };
    const stopTerminalsChange = onTerminalsChange((sessionId) => {
      if (sessionId === currentSessionId) void sendTerminals();
    });
    const shownTerminals = new Set<string>();
    const unwatch = (id: string) => {
      shownTerminals.delete(id);
      unwatchTerminal(id, ws);
    };
    // Task cycles this socket is following, by session id (see scheduler/cycle_events.ts).
    const cycleWatchers = new Map<string, () => void>();
    const unwatchCycle = (sessionId: string) => {
      cycleWatchers.get(sessionId)?.();
      cycleWatchers.delete(sessionId);
    };

    const post = (msg: HostToView) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
      }
    };

    const sendSlashEntries = async () => {
      if (!currentAgent || !currentProvider) return;
      const agent = currentAgent;
      const dir = await openFolder();
      const entries = await harness.listSlashEntries(agent, currentProvider, dir || process.cwd());
      if (agent.id === currentAgent.id) post({ type: 'slashEntriesLoaded', agentId: agent.id, entries });
    };

    const stopAcpCommands = harness.onAcpCommands((agentId) => {
      if (agentId === currentAgent?.id) void sendSlashEntries();
    });

    // Only the last answer asked for is sent, here and below: an older one may
    // come after it.
    let reasoningAsked = 0;
    const sendReasoning = async () => {
      const asked = ++reasoningAsked;
      const [agent, provider, sessionId] = [currentAgent, currentProvider, currentSessionId];
      if (!agent) return;
      const asking = provider && harness.reasoningMenu(agent, provider, sessionId ?? undefined).catch(() => null);
      // A provider may take seconds: the levels of another model must not stay.
      const slow = setTimeout(() => {
        if (asked === reasoningAsked) post({ type: 'reasoning', levels: [], current: '', chosen: '' });
      }, 200);
      const menu = await asking;
      clearTimeout(slow);
      const session = sessionId && (await readSession(agent.id, sessionId).catch(() => null));
      if (asked !== reasoningAsked) return;
      const chosen = (session ? session.meta.reasoning : newReasoning) ?? agent.reasoning ?? '';
      post({ type: 'reasoning', levels: menu?.levels ?? [], current: menu?.current ?? '', chosen });
    };
    const stopReasoning = harness.onReasoningChange((agentId) => {
      if (agentId === currentAgent?.id) void sendReasoning();
    });

    let statusAsked = 0;
    const sendSupervisorStatus = async (wake = false) => {
      const asked = ++statusAsked;
      const agentId = currentAgent?.id;
      if (!agentId) return;
      const status = await harness.supervisorStatus(agentId, wake).catch(() => null);
      if (asked === statusAsked) post({ type: 'supervisorStatus', agentId, status });
    };
    const stopReadiness = harness.onReadiness(() => void sendSupervisorStatus());

    const loadAgentsAndSend = async () => {
      try {
        const [agentsRes, configRes] = await Promise.all([loadAgents(), loadConfig()]);
        agents = agentsRes;
        providers = configRes.providers;
        void sendSessions();

        const agentSummaries = agents.map((a) => ({
          id: a.id,
          name: a.name,
          model: a.model,
          provider: a.provider,
          workingDir: a.workingDir?.trim() || undefined,
          ...(a.chatDocker?.enabled ? { docker: a.chatDocker.image?.trim() ?? '', ...(a.chatDocker.network === false ? { dockerOffline: true as const } : {}) } : {}),
          ...(isExternalRunner(configRes.providers.find((p) => p.name === a.provider)?.type) ? { external: true as const } : {}),
          ...supervisorChoice(configRes, a),
        }));
        post({ type: 'agentsLoaded', agents: agentSummaries });
        post({ type: 'voiceConfig', voice: voiceClientConfig(await loadConfig()) });


        // Select the first agent as default if none is active
        if (!currentAgent && agents.length > 0) {
          await startConversation(agents[0]);
          return;
        }

        // If currentAgent is set, check if it was modified on disk and refresh in-place
        if (currentAgent) {
          const freshAgent = agents.find((a) => a.id === currentAgent!.id);
          if (freshAgent) {
            const r = harness.refreshAgentRuntime(
              { agent: currentAgent, provider: currentProvider },
              freshAgent,
              providers,
            );
            if (!r.ok) {
              post({ type: 'error', message: r.error });
              return;
            }
            currentAgent = r.agent;
            currentProvider = r.provider;
            void sendReasoning();
            await sendSlashEntries();
            if (r.toolsChanged || !currentTools) {
              currentTools = resolveTools(currentAgent);
            }
            void sendContextUsage();
          }
        }
      } catch (err) {
        post({
          type: 'error',
          ...codedMessage('error.loadConfig', undefined, ` ${err instanceof Error ? err.message : String(err)}`),
        });
      } finally {
        void sendSupervisorStatus(true);
      }
    };

    /** Of the open conversation, after something it depends on has changed. */
    const sendContextUsage = async (read?: MessageRecord[]) => {
      const [open, agent, provider, sessionId] = [chat, currentAgent, currentProvider, currentSessionId];
      if (!agent || !sessionId) return;
      const messages = read ?? await readSession(agent.id, sessionId).then((s) => s.messages, () => []);
      const usage = await metered(await computeContextUsage(messages, agent.model, provider), agent, provider);
      if (chat === open) post({ type: 'contextUsage', usage });
    };

    const resolveTools = (agent: AgentConfig): Promise<harness.Tool[]> => {
      const tools = harness.resolveAgentTools(agent, harness.tools);
      // The turn that needs them reports the failure.
      tools.catch(() => {});
      return tools;
    };

    /** Make `agent` the one that answers. Synchronous, so that no message sent
     *  meanwhile reaches the previous one: its tools are awaited by the turn.
     *  False when it was already. Without its provider it only can be read. */
    const switchAgent = (agent: AgentConfig): boolean => {
      if (agent.id === currentAgent?.id && currentProvider) return false;
      currentAgent = agent;
      currentProvider = providers.find((p) => p.name === agent.provider) ?? null;
      currentTools = currentProvider ? resolveTools(agent) : null;
      return true;
    };

    /** Leave the open conversation, whose run goes on, for a saved one or for a
     *  new one in `folder`, where it may coordinate tasks. */
    const leaveConversation = (sessionId: string | null, folder?: string, coordinator = false, worktree = false) => {
      chat.leave(follow);
      chat = sessionId ? liveChat(sessionId) : new LiveChat();
      chat.join(follow);
      chat.look(follow, looking);
      currentSessionId = sessionId;
      newFolder = folder;
      newReasoning = undefined;
      newCoordinator = coordinator;
      newWorktree = worktree;
      void sendReasoning();
      post({ type: 'contextUsage', usage: null });
      sendWakes();
      [...shownTerminals].forEach(unwatch);
      void sendTerminals();
    };

    /** Where the open conversation works, or the new one will. */
    const openFolder = async (): Promise<string> => {
      const agent = currentAgent;
      if (!agent) return '';
      if (!currentSessionId) return newFolder ?? agent.workingDir?.trim() ?? '';
      const session = await readSession(agent.id, currentSessionId).catch(() => null);
      return session ? sessionDir(session.meta, agent) : '';
    };

    const startConversation = async (agent: AgentConfig, folder?: string, coordinator?: boolean, worktree?: boolean) => {
      const changed = switchAgent(agent);
      leaveConversation(null, folder, coordinator, worktree);
      if (!currentProvider) {
        post({
          type: 'error',
          ...codedMessage('error.providerMissing', { provider: agent.provider, agent: agent.name }),
        });
      }
      if (changed) void sendSupervisorStatus(true);
      await sendSlashEntries();
      await sendCanvases();
      await resetPluginChoices();
      // Ack, for the desktop assistant: it opens the mic only when the server is
      // on its agent. A refused switch has none.
      if (currentProvider && currentAgent?.id === agent.id) post({ type: 'agentSelected', agentId: agent.id });
    };

    // Only the last list asked for is sent: an older one may come after it.
    let sessionsAsked = 0;
    const sendSessions = async () => {
      const asked = ++sessionsAsked;
      try {
        const list = await listChats(agents, (await loadConfig()).projects ?? []);
        if (asked === sessionsAsked) post({ type: 'sessionsLoaded', ...list });
      } catch (err) {
        console.warn('[web] failed to list the conversations:', err);
      }
    };

    const giveController = (agent: AgentConfig, provider: ProviderConfig, tools: Promise<harness.Tool[]>) => {
      if (!needsController(chat, agent, provider)) return;
      const workingDir = newFolder ?? agent.workingDir?.trim() ?? '';
      chat.use(new WebSessionController({ agent, provider, tools, workingDir, sessionId: currentSessionId ?? undefined }), agent, provider);
    };

    const loadSessionMessagesAndSend = async (agentId: string, sessionId: string) => {
      const opening = chat;
      try {
        await opening.open(follow, async () => {
          const { meta, messages } = await readSession(agentId, sessionId);
          if (chat === opening) {
            setPluginChoices(meta.pluginChoices ?? {});
            // Not waited for: the model's window may have to be asked.
            void sendContextUsage(messages);
          }
          return messages.map(toChatMessage);
        });
      } catch (err) {
        if (chat !== opening) return;
        console.warn('[web] failed to load session messages:', err);
        post({ type: 'error', ...codedMessage('error.loadHistory') });
      }
    };
    // The setting is read every time, so that a change reaches every window.
    const sendMarks = async () => {
      const notify = await loadConfig().then((config) => config.notifications === true, () => false);
      post({ type: 'chatMarks', marks: chatMarks(), notify });
    };
    let stopOpenTasks: (() => void) | undefined;
    const sendWakes = () => post({ type: 'wakes', ...(currentSessionId ? pendingWakes(currentSessionId) : { wakes: [], held: false }) });
    const stopWakesChange = onWakesChange((sessionId) => {
      if (sessionId === currentSessionId) sendWakes();
    });
    const stopChatsChange = onChatsChange((list) => {
      void sendMarks();
      if (list) void sendSessions();
    });

    const onTerminalMessage = async (msg: Extract<ViewToHost, { type: `${'watch' | 'unwatch' | 'close'}Terminal` | `terminal${string}` }>) => {
      const { id } = msg;
      if (msg.type === 'unwatchTerminal') return unwatch(id);
      if (!currentSessionId || !sessionTerminals(currentSessionId).some((t) => t.id === id)) return;
      switch (msg.type) {
        case 'watchTerminal':
          shownTerminals.add(id);
          return watchTerminal(id, ws, (event) => post({ type: 'terminalEvent', id, event }));
        case 'terminalInput':
          return typeInTerminal(id, msg.data);
        case 'terminalResize':
          return resizeTerminal(id, msg.cols, msg.rows);
        case 'terminalDrawn':
          return drawn(id, ws, msg.chars);
        case 'closeTerminal': {
          const program = msg.force ? null : await runningIn(id);
          if (program === null) await closeTerminal(id);
          else post({ type: 'terminalBusy', id, program: program ?? '' });
        }
      }
    };

    const sendSettingsData = async () => {
      try {
        const [config, agentsRes, pluginsFile, mcpServersFile] = await Promise.all([
          loadConfig(),
          loadAgents(),
          loadPlugins(),
          loadMcpServers(),
        ]);
        const availableTools = [
          ...harness.pickerToolNames(harness.tools.list()),
          CANVAS_POLICY,
          WAKE_POLICY,
          WORKTREE_POLICY,
          TERMINAL_POLICY,
          ...(await pluginTools('')).map((t) => t.name),
        ];
        const enrichedServers = mcpServersFile.servers.map((server) => {
          let hasMcpTokens = false;
          try {
            hasMcpTokens = readOAuthBlob(server).tokens != null;
          } catch {
            // Decrypt failures treated as no tokens to prevent settings page crash
          }
          return { ...server, hasMcpTokens };
        });
        post({
          type: 'settingsDataLoaded',
          config,
          agents: agentsRes,
          pluginsFile,
          mcpServersFile: { servers: enrichedServers },
          availableTools,
        });
      } catch (err) {
        console.warn('[web] failed to load settings data:', err);
      }
    };

    const sendPluginPages = async () => {
      try {
        post({ type: 'pluginPagesLoaded', pages: await listPluginPages() });
      } catch (err) {
        console.warn('[web] failed to load plugin pages:', err);
      }
    };

    // Set up file watcher to sync state changes live, just like in VSCode
    const dir = dataDir();
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    const watcher = watch(dir, (eventType, filename) => {
      if (
        filename === 'agents.json' ||
        filename === 'caretaker.json' ||
        filename === 'plugins.json' ||
        filename === 'mcp.json'
      ) {
        void loadAgentsAndSend();
        void sendSettingsData();
      }
      if (filename === 'plugins.json') void sendPluginPages();
    });

    ws.on('close', () => {
      chat.leave(follow);
      stopChatsChange();
      stopWakesChange();
      stopOpenTasks?.();
      watcher.close();
      stopPluginToolCalls();
      stopCanvasChanges();
      stopTerminalsChange();
      [...shownTerminals].forEach(unwatch);
      stopAcpCommands();
      stopReasoning();
      stopReadiness();
      for (const sessionId of [...cycleWatchers.keys()]) unwatchCycle(sessionId);
    });

    ws.on('message', async (data: string) => {
      try {
        const msg = JSON.parse(data) as ViewToHost;
        switch (msg.type) {
          case 'webviewReady':
            post({ type: 'ready' });
            void sendMarks();
            stopOpenTasks ??= onOpenTasks((tasks, finished) => post({ type: 'openTasks', tasks, finished }));
            await resetPluginChoices();
            void sendPluginPages();
            await loadAgentsAndSend();
            return;
          case 'start': {
            if (currentAgent && !currentProvider) {
              post({
                type: 'error',
                ...codedMessage('error.providerMissing', { provider: currentAgent.provider, agent: currentAgent.name }),
              });
              return;
            }
            if (!currentAgent || !currentProvider || !currentTools) {
              post({
                type: 'error',
                ...codedMessage('error.noAgent'),
              });
              return;
            }

            if (currentSessionId) userWrote(currentSessionId);
            giveController(currentAgent, currentProvider, currentTools);

            void sendSupervisorStatus(true);
            const into = chat;
            await modeSaved;
            await into.start(
              {
                prompt: msg.prompt,
                attachments: msg.attachments,
                voice: msg.voice,
                plugins: { choices: pluginChoices, instructions: msg.pluginInstructions },
                queueId: msg.queueId,
                reasoning: newReasoning,
                coordinator: newCoordinator,
                // A saved one is asked each time, or closing it would make another.
                worktree: currentSessionId ? msg.worktree : newWorktree,
                editor: msg.editor,
              },
              follow,
            );
            return;
          }
          case 'compact': {
            if (!currentAgent || !currentProvider || !currentTools || !currentSessionId || chat.running) return;
            giveController(currentAgent, currentProvider, currentTools);
            await chat.compact(msg.focus);
            return;
          }
          case 'looking':
            looking = msg.on;
            chat.look(follow, looking);
            return;
          case 'readTask':
            void readTask(msg.taskId).catch(() => {});
            return;
          case 'abort':
            chat.abort();
            return;
          case 'unqueue':
            chat.unqueue(msg.id);
            return;
          case 'cancelWake':
            if (currentSessionId) cancelWake(currentSessionId, msg.id);
            return;
          case 'permission_response':
            chat.answer(msg.id, msg.decision);
            return;
          case 'selectAgent': {
            const agent = agents.find((a) => a.id === msg.agentId);
            if (agent) await startConversation(agent);
            return;
          }
          case 'selectSession': {
            const agent = msg.agentId ? agents.find((a) => a.id === msg.agentId) : currentAgent;
            if (!agent) return;
            // The messages first: the agent's MCP servers may take their time.
            const changed = switchAgent(agent);
            leaveConversation(msg.sessionId);
            await sendCanvases();
            await loadSessionMessagesAndSend(agent.id, msg.sessionId);
            if (changed) {
              void sendSupervisorStatus(true);
              post({ type: 'agentSelected', agentId: agent.id });
            }
            await sendSlashEntries();
            return;
          }
          case 'createSession': {
            const agent = msg.agentId ? agents.find((a) => a.id === msg.agentId) : currentAgent;
            if (agent) await startConversation(agent, msg.workingDir, msg.coordinator, msg.worktree);
            return;
          }
          case 'deleteSession': {
            try {
              const agentId = msg.agentId ?? currentAgent?.id;
              if (agentId) {
                // Before anything is awaited: the view opens another one at once.
                if (currentSessionId === msg.sessionId) leaveConversation(null);
                await removeChat(agentId, msg.sessionId);
                await sendSessions();
              }
            } catch (err) {
              post({ type: 'error', ...codedMessage('error.deleteConversation', undefined, ` ${err}`) });
            }
            return;
          }
          case 'archiveSession': {
            try {
              if (msg.archived) {
                await closeSessionTerminals(msg.sessionId);
                await closeWorktree(msg.agentId, msg.sessionId);
              }
              await setSessionArchived({ agentId: msg.agentId, id: msg.sessionId }, msg.archived);
              if (msg.archived) {
                setUnread(msg.sessionId, null);
                if (!chatRunning(msg.sessionId)) void removeChatContainer(msg.sessionId);
              }
            } catch (err) {
              post({ type: 'error', ...codedMessage('error.archiveConversation', undefined, ` ${err}`) });
            }
            chatsChanged(true);
            return;
          }
          case 'getSettingsData':
            void sendSettingsData();
            return;
          case 'saveConfig':
            try {
              const idError = validateProjectIds(msg.config.projects || []);
              if (idError) { post({ type: 'error', message: idError }); return; }
              // Project deletion goes only through DELETE /api/projects/:id: a stale
              // settings form copy must not delete a project created over REST.
              const prev = await loadConfig();
              msg.config.projects = keepMissingProjects(prev.projects || [], msg.config.projects || []);

              // The settings form saves the whole config through here, so this
              // — not POST /api/projects — is the write path that actually
              // needs to enforce the repository-URL rules.
              for (const project of msg.config.projects || []) {
                const repoUrlError = validateRepositoryUrl(project.repositoryUrl || '');
                if (repoUrlError) {
                  post({ type: 'error', message: `Project "${project.name}": ${repoUrlError}` });
                  return;
                }
              }
              await saveConfig(msg.config);
              // The user has just asked for it: not at the next hourly check.
              if (JSON.stringify(msg.config.chatRetention) !== JSON.stringify(prev.chatRetention)) void applyRetention().catch(() => {});
              // Whether to notify travels with the marks.
              chatsChanged();
              post({ type: 'voiceConfig', voice: voiceClientConfig(msg.config) });
              void loadAgentsAndSend();
              void sendSettingsData();
            } catch (err) {
              post({ type: 'error', ...codedMessage('error.saveConfig', undefined, ` ${err}`) });
            }
            return;
          case 'saveAgent':
            try {
              const agentsList = await loadAgents();
              const existingIdx = agentsList.findIndex((a) => a.id === msg.agent.id);
              if (existingIdx !== -1) {
                agentsList[existingIdx] = msg.agent;
              } else {
                agentsList.push(msg.agent);
              }
              await saveAgents(agentsList);
              void loadAgentsAndSend();
              void sendSettingsData();
            } catch (err) {
              post({ type: 'error', ...codedMessage('error.saveAgent', undefined, ` ${err}`) });
            }
            return;
          case 'setSupervisor':
            try {
              const agentsList = await loadAgents();
              const agent = agentsList.find((a) => a.id === msg.agentId);
              if (!agent) return;
              agent.supervisor = { ...agent.supervisor, enabled: msg.on };
              await saveAgents(agentsList);
              void loadAgentsAndSend();
              void sendSettingsData();
            } catch (err) {
              post({ type: 'error', ...codedMessage('error.saveAgent', undefined, ` ${err}`) });
            }
            return;
          case 'deleteAgent':
            try {
              let agentsList = await loadAgents();
              agentsList = agentsList.filter((a) => a.id !== msg.agentId);
              await saveAgents(agentsList);
              void loadAgentsAndSend();
              void sendSettingsData();
            } catch (err) {
              post({ type: 'error', ...codedMessage('error.deleteAgent', undefined, ` ${err}`) });
            }
            return;
          case 'savePluginSource':
            try {
              if (msg.source.id) {
                await patchSource(msg.source.id, {
                  url: msg.source.url,
                  ref: msg.source.ref,
                  authToken: msg.source.authToken,
                  refreshOnStart: msg.source.refreshOnStart,
                });
              } else {
                await createSource(msg.source);
              }
              void loadAgentsAndSend();
              void sendSettingsData();
            } catch (err) {
              post({ type: 'error', ...codedMessage('error.savePluginSource', undefined, ` ${err}`) });
            }
            return;
          case 'deletePluginSource':
            try {
              await deleteSource(msg.sourceId);
              void loadAgentsAndSend();
              void sendSettingsData();
            } catch (err) {
              post({ type: 'error', ...codedMessage('error.deletePluginSource', undefined, ` ${err}`) });
            }
            return;
          case 'setPluginChoice': {
            setPluginChoices({ ...pluginChoices, [msg.key]: msg.value });
            if (currentAgent && currentSessionId) {
              await updateSessionPluginChoices({ agentId: currentAgent.id, id: currentSessionId }, pluginChoices);
            }
            await rememberPluginChoice(currentAgent?.id, msg.key, msg.value);
            return;
          }
          case 'setReasoning':
            if (!currentAgent) return;
            if (currentSessionId) await updateSessionReasoning({ agentId: currentAgent.id, id: currentSessionId }, msg.value);
            else newReasoning = msg.value;
            harness.reasoningChanged(currentAgent.id);
            return;
          case 'setCoordinator': {
            if (!currentAgent) return;
            if (!currentSessionId) {
              newCoordinator = msg.on;
              return;
            }
            chat.holdQueue();
            const [agent, id] = [currentAgent, currentSessionId];
            modeSaved = modeSaved
              .then(async () => {
                const { meta } = await readSession(agent.id, id);
                const projectId = msg.on ? resolveProjectIdForDir(await sessionDir(meta, agent), (await loadConfig()).projects ?? []) : null;
                if (msg.on && !projectId) post({ type: 'error', ...codedMessage('error.coordinatorNoProject') });
                else if (!!meta.coordinator !== msg.on) await updateSessionCoordinator(meta, projectId);
              })
              .catch((err) => console.warn('[web] how the conversation works was not saved:', err))
              // Every window shows what was saved.
              .finally(() => chatsChanged(true));
            return;
          }
          case 'setPluginExtensions':
            // The plugins.json watcher sends the new pages to every open window.
            try {
              await setPluginExtensions(msg.pluginId, msg.approved);
              void sendSettingsData();
              void sendPluginPages();
            } catch (err) {
              post({ type: 'error', ...codedMessage('error.pluginExtensions', undefined, ` ${err}`) });
            }
            return;
          case 'refreshPluginSource':
            try {
              post({ type: 'refreshingPlugin', sourceId: msg.sourceId });
              const outcome = await refreshSource(msg.sourceId);
              void loadAgentsAndSend();
              void sendSettingsData();
              post({ type: 'refreshPluginOutcome', outcome });
            } catch (err) {
              post({
                type: 'refreshPluginOutcome',
                outcome: { pluginsFound: 0, sha: null, error: String(err) },
              });
            }
            return;
          case 'saveMcpServer':
            try {
              if (msg.server.id) {
                await patchMcpServer(msg.server.id, {
                  name: msg.server.name,
                  enabled: msg.server.enabled,
                  command: msg.server.command,
                  args: msg.server.args,
                  env: msg.server.env,
                  url: msg.server.url,
                  headers: msg.server.headers,
                });
              } else {
                await createMcpServer(msg.server);
              }
              void loadAgentsAndSend();
              void sendSettingsData();
            } catch (err) {
              post({ type: 'error', ...codedMessage('error.saveMcpServer', undefined, ` ${err}`) });
            }
            return;
          case 'deleteMcpServer':
            try {
              await deleteMcpServer(msg.serverId);
              void loadAgentsAndSend();
              void sendSettingsData();
            } catch (err) {
              post({ type: 'error', ...codedMessage('error.deleteMcpServer', undefined, ` ${err}`) });
            }
            return;
          case 'authenticateMcpServer':
            try {
              await authenticateMcpServer(msg.serverId);
              void sendSettingsData();
              post({ type: 'mcpAuthOutcome', serverId: msg.serverId, ok: true });
            } catch (err) {
              post({ type: 'mcpAuthOutcome', serverId: msg.serverId, ok: false, error: String(err) });
            }
            return;
          case 'revokeMcpAuth':
            try {
              await revokeMcpAuth(msg.serverId);
              void sendSettingsData();
              post({ type: 'mcpAuthOutcome', serverId: msg.serverId, ok: true });
            } catch (err) {
              post({ type: 'mcpAuthOutcome', serverId: msg.serverId, ok: false, error: String(err) });
            }
            return;
          case 'fetchModels':

            try {
              // An external agent is started with the command saved here, never
              // with one that comes from the view.
              const saved = msg.provider ? (await loadConfig()).providers.find((p) => p.name === msg.provider) : undefined;
              const result = await harness.fetchProviderModels(
                saved ?? { type: msg.providerType, endpoint: msg.endpoint, apiKey: msg.apiKey },
              );
              post({ type: 'modelsFetched', result });
            } catch (err) {
              post({
                type: 'modelsFetched',
                result: { ok: false, error: String(err) },
              });
            }
            return;
          case 'fetchReasoning': {
            const saved = (await loadConfig()).providers.find((p) => p.name === msg.provider);
            const menu = saved && (await harness.modelReasoning(saved, msg.model).catch(() => null));
            post({ type: 'reasoningFetched', provider: msg.provider, model: msg.model, levels: menu?.levels ?? [], current: menu?.current ?? '', window: saved ? await harness.contextWindow(saved, msg.model) : null });
            return;
          }
          case 'fetchWindows': {
            const [config, all] = await Promise.all([loadConfig(), loadAgents()]);
            post({ type: 'windowsFetched', windows: await harness.agentWindows(all, config.providers) });
            return;
          }
          case 'fetchMcpServerTools':
            try {
              const tools = await listMcpServerTools(msg.serverId);
              post({ type: 'mcpServerToolsFetched', serverId: msg.serverId, tools });
            } catch (err) {
              post({
                type: 'mcpServerToolsFetched',
                serverId: msg.serverId,
                tools: [],
                error: err instanceof Error ? err.message : String(err),
              });
            }
            return;
          case 'fetchAcpRegistry':
            try {
              const agents = await fetchAcpRegistry();
              post({ type: 'acpRegistryFetched', result: { ok: true, agents } });
            } catch (err) {
              post({ type: 'acpRegistryFetched', result: { ok: false, error: String(err) } });
            }
            return;
          case 'installAcpAgent':
            try {
              const agents = await fetchAcpRegistry();
              const preset = agents.find((a) => a.id === msg.agentId);
              if (!preset) throw new Error(`unknown ACP agent "${msg.agentId}"`);
              const installed = await installAcpAgent(preset, (line) =>
                post({ type: 'acpInstallProgress', agentId: msg.agentId, line }),
              );
              post({ type: 'acpInstallResult', agentId: msg.agentId, ok: true, ...installed });
            } catch (err) {
              post({ type: 'acpInstallResult', agentId: msg.agentId, ok: false, error: String(err) });
            }
            return;
          case 'fetchVoiceModels': {
            const { key, withheld } = formKeyFor(msg.endpoint, msg.apiKey, (await loadConfig()).voice);
            try {
              const catalog = await fetchVoiceCatalog(msg.endpoint, key);
              post({ type: 'voiceModelsFetched', result: { ok: true, catalog }, target: msg.target });
            } catch (err) {
              const error = withheld && /\b40[13]\b/.test(String(err)) ? `${KEY_WITHHELD_HINT} (${err})` : String(err);
              post({ type: 'voiceModelsFetched', result: { ok: false, error }, target: msg.target });
            }
            return;
          }
          case 'watchCycle': {
            // Ids name files on disk; the same rule as the bridge parser.
            if (!/^[A-Za-z0-9_-]+$/.test(msg.agentId) || !/^[A-Za-z0-9_-]+$/.test(msg.sessionId)) return;
            const { sessionId } = msg;
            unwatchCycle(sessionId);
            const live = watchCycleStream(sessionId, (event) => post({ type: 'cycleEvent', sessionId, event }));
            if (live) {
              // Running: the prompt, then every event so far, then the tail — all
              // synchronously, so nothing is lost between snapshot and listener.
              cycleWatchers.set(sessionId, live.unwatch);
              post({ type: 'cycleLoaded', sessionId, messages: [toChatMessage(live.prompt!)], running: true });
              for (const event of live.events) post({ type: 'cycleEvent', sessionId, event });
              return;
            }
            try {
              const data = await readSession(msg.agentId, sessionId);
              post({ type: 'cycleLoaded', sessionId, messages: data.messages.map(toChatMessage), running: false });
            } catch (err) {
              console.warn('[web] failed to load task cycle:', err);
              post({ type: 'cycleEvent', sessionId, event: { type: 'error', message: 'Cycle session not found' } });
            }
            return;
          }
          case 'unwatchCycle':
            if (/^[A-Za-z0-9_-]+$/.test(msg.sessionId)) unwatchCycle(msg.sessionId);
            return;
          case 'runService': {
            const service = (await loadConfig()).scheduler?.tasks?.find((t) => t.id === msg.serviceId);
            if (!service || !isRunnableService(service)) {
              post({ type: 'error', ...codedMessage('error.serviceNotRunnable', { id: msg.serviceId }) });
              return;
            }
            post({ type: 'serviceRunActive', serviceId: service.id, runId: runServiceNow(service) });
            return;
          }
          case 'watchServiceRun': {
            // A service run lives only in memory while running; its log is on disk after.
            const { runId } = msg;
            unwatchCycle(runId);
            const live = watchCycleStream(runId, (event) => post({ type: 'cycleEvent', sessionId: runId, event }));
            if (!live) {
              post({ type: 'cycleEvent', sessionId: runId, event: { type: 'done' } });
              return;
            }
            cycleWatchers.set(runId, live.unwatch);
            post({
              type: 'cycleLoaded',
              sessionId: runId,
              messages: live.prompt ? [toChatMessage(live.prompt)] : [],
              running: true,
            });
            for (const event of live.events) post({ type: 'cycleEvent', sessionId: runId, event });
            return;
          }
          case 'openTerminal':
            if (currentAgent && currentSessionId) await openChatTerminal(currentAgent, currentSessionId);
            return;
          case 'watchTerminal':
          case 'unwatchTerminal':
          case 'terminalInput':
          case 'terminalResize':
          case 'terminalDrawn':
          case 'closeTerminal':
            await onTerminalMessage(msg);
            return;
          case 'getTaskRuns':
            try {
              const runs = await loadTaskRuns(msg.taskId);
              post({ type: 'taskRunsLoaded', taskId: msg.taskId, runs });
              const runId = activeServiceRun(msg.taskId);
              if (runId) post({ type: 'serviceRunActive', serviceId: msg.taskId, runId });
            } catch (err) {
              console.error('[web] failed to load task runs:', err);
              post({
                type: 'error',
                ...codedMessage('error.loadTaskRuns', undefined, ` ${err instanceof Error ? err.message : String(err)}`),
              });
            }
            return;
        }
      } catch (err) {
        console.error('[web] WebSocket message handling failed:', err);
      }
    });
  });

  return {
    connections: () => wss.clients.size,
    close: () => {
      stopRetention();
      stopChatContainers();
      stopAllChats();
      closeAllTerminals();
      stopPushNotices();
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.terminate();
      nodeServer.close();
    },
  };
}
