// Wire protocol between the extension host and the chat webview.
// Both sides import these types so a change here forces both ends to
// update. Event names mirror the sister repo's SSE protocol where the
// concepts overlap, adapted to the in-process model.
//
// The webview is hostile until proven otherwise: messages arriving on
// the host side must be runtime-validated with `parseViewToHost`. The
// other direction (host → view) is trusted because the host builds the
// messages itself.

export type AgentConfig = any;
export type CaretakerConfig = any;
export type PluginsFile = any;
export type McpServerConfig = any;

export type ConfirmDecision = 'once' | 'always' | 'reject';

export interface AgentSummary {
  id: string;
  name: string;
  model: string;
  provider: string;
  /** Whether a supervisor answers its confirmations. Absent where it cannot. */
  supervisor?: boolean;
  /** Its commands run in Docker: its own image, '' when it has none. */
  docker?: string;
  /** That those commands reach no network. */
  dockerOffline?: true;
  /** It runs on Claude Code or is an ACP agent, bound to the directory it starts in. */
  external?: true;
  /** The agent's own folder. Web server only, like the chats' folders below. */
  workingDir?: string;
}

/** A level of a model, in its provider's own words. */
export interface ReasoningLevel {
  value: string;
  name: string;
  description?: string;
}

/** Why the supervisor left a call to the user: its reason, or why it has none. */
export interface SupervisorDoubt {
  reason: string;
  failed?: 'timeout' | 'unreadable' | 'too-long' | 'tool' | 'error' | 'unavailable' | 'no-args';
}

/** Whether the supervisor can answer at once. `asleep`: it starts again with the
 *  next message. `failed`: confirmations come to the user, `detail` says more. */
export interface SupervisorStatus {
  state: 'warming' | 'ready' | 'asleep' | 'failed';
  failed?: 'timeout' | 'error' | 'unavailable';
  detail?: string;
}

export interface SessionSummary {
  id: string;
  title: string;
  updatedAt: string;
  agentId?: string;
  /** Where it works, '' for no folder. */
  dir?: string;
  /** Key of the ChatFolder it is listed under. */
  folder?: string;
  /** Its agent starts tasks instead of working itself. False = it did before. */
  coordinator?: boolean;
  /** The git worktree it works in; `dir` is then where that was made from. */
  worktree?: { branch: string; dir: string };
  /** One it has gone back to its folder from, still there. */
  leftWorktree?: { branch: string };
  /** The branch of the last one it had, closed since. */
  closedBranch?: string;
  /** In the archive, until something is written in it. */
  archived?: true;
}

/** A conversation found by what was said in it: the words found and those around them. */
export interface ChatMatch {
  agentId: string;
  id: string;
  before: string;
  hit: string;
  after: string;
  /** The message's `createdAt`. */
  at: string;
}

/** What the conversations are grouped by: a project, or a plain directory. */
export interface ChatFolder {
  /** `project:<id>`, the directory's path, or '' for no folder. Saved in
   *  ui-state.json for the closed groups. */
  key: string;
  name: string;
  path: string;
  project?: true;
  /** The directory is no longer on disk. */
  missing?: true;
  /** Of a project: its Docker image, which goes before the agent's. */
  dockerImage?: string;
}

/** A task in the chat list. */
export interface OpenTask {
  id: string;
  title: string;
  projectId: string;
  projectName: string;
  /** `done` only until the user opens it. */
  status: 'draft' | 'planning' | 'active' | 'reviewing' | 'paused' | 'blocked' | 'done';
  steps: number;
  stepsDone: number;
  /** Who carries it on in its status. */
  agentId?: string;
  createdAt: string;
  /** Why it is blocked. */
  reason?: string;
  mark?: ChatMark;
  /** A chat started it and tells the user how it goes: no notice of its own. */
  fromChat?: true;
}

/** A done task that a chat started. */
export type FinishedTask = Pick<OpenTask, 'id' | 'projectId'> & {
  /** The branch its work was merged into, once it was. */
  merged?: string;
  /** Merged on the site, and the project's folder has yet to get it. */
  pull?: true;
  request?: TaskRequestInfo;
};

/** The pull request (GitLab: merge request) of a task's branch. */
export interface TaskRequestInfo {
  service: ForgeKind;
  number: number;
  url: string;
  /** The commit it was last given. */
  commit: string;
  /** Not read yet when missing. */
  now?: RequestNow;
}

export interface ToolAttachmentRecord {
  mime: string;
  id: string;
  name?: string;
  base64?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool' | 'compaction';
  content: string;
  /** Where the conversation was compacted; `content` is the note, or empty. */
  compaction?: CompactionInfo;
  parts?: Array<
    | { type: 'text'; text: string }
    | { type: 'thinking'; text: string }
    | { type: 'tool_use'; id: string; name: string; args: unknown }
  >;
  toolCallId?: string;
  attachments?: ToolAttachmentRecord[];
  /** Of an assistant message: the model that wrote it. */
  model?: string;
  /** Task cycle closing notice (handoff recap); rendered as a notice. */
  recap?: true;
  /** Of a user message that caretaker wrote: what made the agent go on by itself. */
  wake?: WakeEvent[];
  /** Of a tool result: what the supervisor approved in the user's place. */
  supervised?: SupervisedCall[];
  createdAt: string;
}

/** Live events of a running task cycle or service run: the chat's own stream events. */
export type CycleEvent =
  /** A user turn known only mid-run (the email triage prompt). */
  | { type: 'user'; text: string }
  /** The model that answers from here on. */
  | { type: 'model'; model: string }
  | { type: 'chunk'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_call'; id: string; name: string; args: unknown }
  | { type: 'tool_result'; id: string; content: string }
  | { type: 'done' }
  /** `code` and `params`: what the view translates the message by. */
  | { type: 'error'; message: string; code?: string; params?: Record<string, string | number> };

export interface ContextUsage {
  lastTokens: number;
  contextWindow: number | null;
  percent: number | null;
  compaction?: CompactionStatus;
}

/** When the conversation is compacted (the CLI's `harness/compaction.ts`). */
export interface CompactionStatus {
  /** `agent`: an external one, which does it by itself. */
  mode: 'percent' | 'tokens' | 'off' | 'agent';
  value?: number;
  /** The tokens at which it happens; null: never, as things are. */
  at: number | null;
  /** The setting is the agent's, not the general one. */
  own: boolean;
  model: string;
  /** The host can do it when asked. */
  now?: boolean;
}

export interface CompactionInfo {
  kind: 'light' | 'summary';
  before: number;
  after: number;
}

export type CompactionEvent =
  | { state: 'started' }
  | { state: 'done'; info: CompactionInfo; note: string }
  /** `stopped`: it failed too many times and is no longer tried. */
  | { state: 'failed'; error: string; stopped: boolean }
  /** Asked for, and too short to be worth it. */
  | { state: 'nothing' }

import type { AcpAgentPreset, ForgeKind, PronunciationEntry, PendingWake, ProviderConfig, RequestNow, SlashEntry, SupervisedCall, WakeEvent } from 'caretaker-types';

export type ModelsResult =
  | {
      ok: true;
      ids: string[];
      /** ACP only: names by id, and the name of the one the agent uses on its own. */
      names?: Record<string, string>;
      current?: string;
    }
  | { ok: false; error: string };

export type AcpRegistryResult =
  | { ok: true; agents: AcpAgentPreset[] }
  | { ok: false; error: string };

export type RefreshOutcome = {
  pluginsFound: number;
  sha: string | null;
  error: string | null;
};

/** Voice settings the renderer is allowed to see. The API key is deliberately
 *  absent: the renderer only talks to the local /api/voice/* proxies. */
/** A speech endpoint's installed models, split by task. Speaches reports `task`
 *  per model and embeds each TTS model's own voices, so one /v1/models fetch fills
 *  every field. Endpoints that report neither degrade to plain id lists. */
export type VoiceCatalog = {
  stt: string[];
  tts: Array<{
    id: string;
    voices: Array<{ id: string; language?: string; gender?: string }>;
  }>;
};

export type VoiceCatalogResult =
  | { ok: true; catalog: VoiceCatalog }
  | { ok: false; error: string };

export type BuiltinVoiceStatus = {
  runtime: { installed: boolean; version: string; loadError?: string };
  languages: Array<{ id: string; code: string; nativeVoice: string; installed: boolean; bytes: number }>;
  stt: Array<{ id: 'tiny' | 'base' | 'small'; installed: boolean; bytes: number }>;
  voices: string[];
  /** Shipped dictionary defaults by ISO code (the view cannot import the CLI). */
  defaults: Record<string, PronunciationEntry[]>;
};

export type BuiltinInstallProgress =
  | { step: 'runtime' | 'bundle' | 'model'; file: string; received: number; total: number }
  | { step: 'done'; status: BuiltinVoiceStatus }
  | { step: 'error'; message: string };

export type VoiceClientConfig = {
  enabled: boolean;
  /** An endpoint is configured. The URL itself is not needed client-side. */
  configured: boolean;
  /** Synthesis is configured for the selected engine; conversation mode requires it. */
  canSpeak: boolean;
  lang?: string;
  /** See VoiceConfig.sttEngine. Set only when configured; the renderer sends PCM WAV for 'builtin'. */
  sttEngine?: 'endpoint' | 'builtin';
  /** See VoiceConfig.playbackBufferMs. */
  playbackBufferMs?: number;
};


/** A plugin page the user turned on (web server only). */
export interface PluginPage {
  point: 'ui.backdrop' | 'ui.view' | 'ui.panel';
  /** `<plugin id>/<page id>` */
  key: string;
  plugin: string;
  /** Menu entry of a `ui.view`, title of a `ui.panel`. */
  label?: string;
  /** Of a `ui.panel`, in pixels. */
  height?: number;
  src: string;
  permissions: string[];
  /** Its menus in the chat's panel; `key` is `<plugin id>/<menu id>`. */
  selects: { id: string; label: string; key: string }[];
}

/** What a page adds to the system prompt; `page` is its key. */
export interface PageInstructions {
  page: string;
  text: string;
}

export type StepStatus = 'pending' | 'in_progress' | 'done' | 'skipped';

/** A phase of a plan, or an item of a checklist. */
export interface CanvasStep {
  id: string;
  title: string;
  details?: string;
  status: StepStatus;
}

/** A canvas without its content, which the view loads as a page. */
export interface CanvasSummary {
  id: string;
  name: string;
  format: 'markdown' | 'html';
  /** One that the view draws itself: with its steps and, for a plan, its text. */
  kind?: 'plan' | 'checklist';
  content?: string;
  steps?: CanvasStep[];
  approval?: 'waiting' | 'given' | 'discarded';
  /** null when it belongs to no conversation: a copy, or one that outlived it. */
  sessionId: string | null;
  saved: boolean;
  open: boolean;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

/** A terminal of the open conversation. */
export interface TerminalSummary {
  id: string;
  /** Its number among those of the conversation. */
  n: number;
  dir: string;
  /** In the conversation's container. */
  docker?: true;
  /** `ended`: kept because what it shows, or `error`, says why. */
  state: 'starting' | 'running' | 'ended';
  error?: { message: string; code?: string; params?: Record<string, string | number> };
  exitCode?: number;
}

/** What a window shows of one. `screen` replaces all it had. */
export type TerminalEvent =
  | { kind: 'screen'; data: string; cols: number; rows: number }
  | { kind: 'data'; data: string }
  | { kind: 'size'; cols: number; rows: number };

/** A tool call being written: its place in the answer, how long its arguments
 *  are so far, how they start and how they end. */
export interface ToolDraft {
  index: number;
  name: string;
  chars: number;
  start: string;
  end: string;
}

/** What the list says of a conversation: its agent is at work, waits for a
 *  confirmation, or finished or failed while nobody was looking. */
export type ChatMark = 'working' | 'confirm' | 'unread' | 'failed';

/** A message as it was typed, waiting for the agent's next step. */
export interface QueuedInput {
  id: string;
  prompt: string;
  attachments?: Array<{ name: string; mime: string; base64: string }>;
}

/** Something that happened in a run before the conversation was opened. */
export interface LiveEvent {
  at: string;
  msg: HostToView;
}

export type HostToView =
  | { type: 'ready' }
  | { type: 'agentsLoaded'; agents: AgentSummary[] }
  | { type: 'sessionsLoaded'; sessions: SessionSummary[]; folders?: ChatFolder[] }
  /** By session id; the others have none. Web server only. */
  | { type: 'chatMarks'; marks: Record<string, ChatMark>; /** The user wants notifications. */ notify: boolean }
  /** Those of the chat list, in its order. Web server only. */
  /** `finished`: the done tasks that chats started. */
  | { type: 'openTasks'; tasks: OpenTask[]; finished?: FinishedTask[] }
  /** The new conversation got its first message, and with it an id. */
  | { type: 'sessionCreated'; agentId: string; sessionId: string }
  /** Agent switch finished server-side (tools resolved, sessions sent). Web server only. */
  | { type: 'agentSelected'; agentId: string }
  /** What the agent's `/` menu offers. */
  | { type: 'slashEntriesLoaded'; agentId: string; entries: SlashEntry[] }
  /** Desktop assistant trigger. Injected into the page by the Electron main
   *  process (`executeJavaScript`), never sent by a server. */
  | { type: 'assistantActivate'; agentId: string }
  /** `live`: a run is on, and this is what it did since `messages`; the rest follows. */
  | { type: 'sessionLoaded'; messages: ChatMessage[]; live?: LiveEvent[] }
  /** Sent from another window on the same conversation, like `queued`. */
  | ({ type: 'userMessage' } & Omit<QueuedInput, 'id'>)
  | { type: 'queued'; message: QueuedInput }
  /** The agent of the open conversation goes on by itself. */
  | { type: 'wake'; events: WakeEvent[] }
  /** What the open conversation waits for. `held`: it went on by itself too many
   *  times, and waits for the user. */
  | { type: 'wakes'; wakes: PendingWake[]; held: boolean }
  /** The model that answers from here on. */
  | { type: 'model'; model: string }
  | { type: 'chunk'; text: string }
  | { type: 'thinking'; text: string }
  /** The model is writing a call; sent again as its arguments grow. */
  | ({ type: 'tool_draft' } & ToolDraft)
  | { type: 'tool_call'; id: string; name: string; args: unknown }
  | { type: 'tool_result'; id: string; content: string }
  | { type: 'permission_request'; id: string; toolName: string; args: unknown; supervisor?: SupervisorDoubt }
  /** Answered in some window, or the turn is over. */
  | { type: 'permission_resolved'; id: string }
  /** Sent whenever it changes; null when the agent has no supervisor. */
  | { type: 'supervisorStatus'; agentId: string; status: SupervisorStatus | null }
  /** The supervisor is judging a call to this tool; null when it has done. */
  | { type: 'supervising'; tool: string | null }
  /** A new conversation's worktree is being made ready: the command under way,
   *  '' while git works, null when it is over. */
  | { type: 'preparing'; command: string | null }
  /** It approved the call `id`, or one made by the sub-agent that call runs. */
  | { type: 'supervised'; id: string; approval: SupervisedCall }
  | { type: 'done' }
  /** `code` and `params`: what the view translates the message by. */
  | { type: 'error'; message: string; code?: string; params?: Record<string, string | number> }
  /** Queued messages went to the model together, as one user turn. */
  | { type: 'queueSent'; ids: string[] }
  /** Queued messages that will not be sent (Stop, or the turn failed). */
  | { type: 'queueReturned'; ids: string[] }
  /** Answer to `unqueue`; none when the message had already been sent. */
  | { type: 'queueRemoved'; id: string }
  | { type: 'contextUsage'; usage: ContextUsage | null }
  | { type: 'compaction'; event: CompactionEvent }
  /** Answer to `fetchWindows`: the context window of each native agent's model. */
  | { type: 'windowsFetched'; windows: Record<string, number | null> }
  | {
      type: 'settingsDataLoaded';
      config: CaretakerConfig;
      agents: AgentConfig[];
      pluginsFile: PluginsFile;
      mcpServersFile: { servers: McpServerConfig[] };
      availableTools: string[];
    }
  | { type: 'modelsFetched'; result: ModelsResult }
  | { type: 'acpRegistryFetched'; result: AcpRegistryResult }
  /** `tools` carry the server's own (unprefixed) names; empty with `error` on failure. */
  | {
      type: 'mcpServerToolsFetched';
      serverId: string;
      tools: { name: string; description?: string }[];
      error?: string;
    }
  | { type: 'acpInstallProgress'; agentId: string; line: string }
  | {
      type: 'acpInstallResult';
      agentId: string;
      ok: boolean;
      command?: string;
      args?: string[];
      env?: Record<string, string>;
      error?: string;
    }
  | { type: 'pluginPagesLoaded'; pages: PluginPage[] }
  /** The reasoning levels of the open conversation: those of its model (none = no
   *  choice), the one in use when known, and the one chosen, '' for automatic. It
   *  may be one the model does not have: then nothing is asked of the model. Web
   *  server only. */
  | { type: 'reasoning'; levels: ReasoningLevel[]; current: string; chosen: string }
  /** The levels an agent on that provider and model can have as its default, and
   *  the model's context window, null when nobody says it. */
  | { type: 'reasoningFetched'; provider: string; model: string; levels: ReasoningLevel[]; current: string; window: number | null }
  /** What the open session has chosen in the plugins' menus, by menu key. */
  | { type: 'pluginChoices'; choices: Record<string, string> }
  /** The open conversation's canvases; `show` is the one the agent wants seen. */
  | { type: 'canvasesLoaded'; canvases: CanvasSummary[]; show?: string }
  /** Some canvas changed, of any conversation: the saved ones may be others. */
  | { type: 'canvasesChanged' }
  /** The open conversation's terminals. `unavailable`: why this computer cannot
   *  have any. Web server only. */
  | { type: 'terminalsLoaded'; terminals: TerminalSummary[]; unavailable?: NonNullable<TerminalSummary['error']> }
  | { type: 'terminalEvent'; id: string; event: TerminalEvent }
  /** Not closed: a program runs in it, '' when its name is not known. */
  | { type: 'terminalBusy'; id: string; program: string }
  | { type: 'pluginToolCall'; page: string; tool: string; args: unknown }
  | { type: 'refreshingPlugin'; sourceId: string }
  | { type: 'refreshPluginOutcome'; outcome: RefreshOutcome }
  | { type: 'taskRunsLoaded'; taskId: string; runs: any[] }
  | { type: 'mcpAuthOutcome'; serverId: string; ok: boolean; error?: string }
  | { type: 'voiceConfig'; voice: VoiceClientConfig | null }
  | { type: 'voiceModelsFetched'; result: VoiceCatalogResult; target?: 'stt' | 'tts' }
  | { type: 'cycleLoaded'; sessionId: string; messages: ChatMessage[]; running: boolean }
  | { type: 'cycleEvent'; sessionId: string; event: CycleEvent }
  /** A service run is in flight (started by hand or by its cron); follow it with watchServiceRun. */
  | { type: 'serviceRunActive'; serviceId: string; runId: string };


/** The file open in the panel's editor, and the lines the cursor or the selection is on. */
export interface EditorAt {
  path: string;
  from?: number;
  to?: number;
  /** With changes that are not on disk. */
  unsaved?: true;
}

/** It goes in what the model reads: a path on one line, and numbers. */
function editorAt(value: unknown): EditorAt | null {
  if (!isRecord(value) || typeof value.path !== 'string' || !value.path || value.path.length > 1000 || /[\x00-\x1f]/.test(value.path)) return null;
  const line = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0;
  return {
    path: value.path,
    ...(line(value.from) ? { from: value.from, ...(line(value.to) && value.to > value.from ? { to: value.to } : {}) } : {}),
    ...(value.unsaved === true ? { unsaved: true as const } : {}),
  };
}

export type ViewToHost =
  /** `queueId`: sent while a turn is running; it waits, unless that turn is over.
   *  `worktree`: from this message on a saved conversation works in a worktree. */
  | { type: 'start'; queueId?: string; prompt: string; attachments?: Array<{ name: string; mime: string; base64: string }>; voice?: boolean; pluginInstructions?: PageInstructions[]; worktree?: true; editor?: EditorAt }
  | { type: 'abort' }
  /** Compact the open conversation now. Web server only. */
  | { type: 'compact'; focus?: string }
  | { type: 'fetchWindows' }
  /** Whether the user has the open conversation before them. */
  | { type: 'looking'; on: boolean }
  /** The user has a finished task open. Web server only. */
  | { type: 'readTask'; taskId: string }
  | { type: 'unqueue'; id: string }
  | { type: 'cancelWake'; id: string }
  | { type: 'permission_response'; id: string; decision: ConfirmDecision }
  | { type: 'selectAgent'; agentId: string }
  /** Without `agentId`, the agent in use. */
  | { type: 'selectSession'; sessionId: string; agentId?: string }
  | { type: 'deleteSession'; sessionId: string; agentId?: string }
  /** Into the archive, or out of it. */
  | { type: 'archiveSession'; sessionId: string; agentId: string; archived: boolean }
  /** `workingDir`: '' for no folder, absent for the agent's own. */
  | { type: 'createSession'; agentId?: string; workingDir?: string; coordinator?: boolean; worktree?: boolean }
  | { type: 'webviewReady' }
  | { type: 'getSettingsData' }
  | { type: 'saveConfig'; config: CaretakerConfig }
  | { type: 'saveAgent'; agent: AgentConfig }
  | { type: 'deleteAgent'; agentId: string }
  | { type: 'setSupervisor'; agentId: string; on: boolean }
  | { type: 'savePluginSource'; source: any }
  | { type: 'deletePluginSource'; sourceId: string }
  | { type: 'refreshPluginSource'; sourceId: string }
  /** `approved`: the permissions shown to the user, or null to turn the extensions off. */
  | { type: 'setPluginExtensions'; pluginId: string; approved: string[] | null }
  | { type: 'setPluginChoice'; key: string; value: string }
  /** Of the open conversation, from its next message; '' = automatic. */
  | { type: 'setReasoning'; value: string }
  /** Whether the agent of the open conversation coordinates tasks, from its next turn. */
  | { type: 'setCoordinator'; on: boolean }
  /** Of a saved provider; an external agent is started for it. */
  | { type: 'fetchReasoning'; provider: string; model: string }
  | { type: 'saveMcpServer'; server: any }
  | { type: 'deleteMcpServer'; serverId: string }
  /** `provider`: the name of a saved one, for an external agent. */
  | { type: 'fetchModels'; provider?: string; providerType?: ProviderConfig['type']; endpoint: string; apiKey?: string }
  | { type: 'fetchAcpRegistry' }
  /** List one configured MCP server's tools for the agent tool picker. */
  | { type: 'fetchMcpServerTools'; serverId: string }
  | { type: 'installAcpAgent'; agentId: string }
  | { type: 'fetchVoiceModels'; endpoint: string; apiKey?: string; target?: 'stt' | 'tts' }
  | { type: 'getTaskRuns'; taskId: string }
  | { type: 'authenticateMcpServer'; serverId: string }
  | { type: 'revokeMcpAuth'; serverId: string }
  | { type: 'watchCycle'; agentId: string; sessionId: string }
  /** Also stops following a service run (pass its run id). */
  | { type: 'unwatchCycle'; sessionId: string }
  | { type: 'runService'; serviceId: string }
  | { type: 'watchServiceRun'; runId: string }
  /** In the open conversation, where it works. */
  | { type: 'openTerminal' }
  /** Its screen comes first, then what it writes. */
  | { type: 'watchTerminal'; id: string }
  | { type: 'unwatchTerminal'; id: string }
  | { type: 'terminalInput'; id: string; data: string }
  | { type: 'terminalResize'; id: string; cols: number; rows: number }
  /** So many characters more are on the window's screen. */
  | { type: 'terminalDrawn'; id: string; chars: number }
  /** Without `force`, one where a program runs is not closed: see `terminalBusy`. */
  | { type: 'closeTerminal'; id: string; force?: true };

const optionalString = <K extends string>(value: Record<string, unknown>, key: K): { [P in K]?: string } =>
  (typeof value[key] === 'string' ? { [key]: value[key] } : {}) as { [P in K]?: string };

/** Runtime validator for messages coming from the webview. Returns
 * the typed message on success, or null on any structural mismatch.
 * Keep this exhaustive — adding a new `ViewToHost` variant must add a
 * branch here, otherwise the host will silently drop it.
 */
export function parseViewToHost(value: unknown): ViewToHost | null {
  if (!isRecord(value)) return null;
  const type = value.type;

  switch (type) {
    case 'start': {
      if (typeof value.prompt !== 'string') return null;
      let attachments: Array<{ name: string; mime: string; base64: string }> | undefined = undefined;
      if ('attachments' in value) {
        if (!Array.isArray(value.attachments)) return null;
        attachments = [];
        for (const att of value.attachments) {
          if (typeof att !== 'object' || att === null) return null;
          if (typeof att.name !== 'string' || typeof att.mime !== 'string' || typeof att.base64 !== 'string') return null;
          attachments.push({ name: att.name, mime: att.mime, base64: att.base64 });
        }
      }
      const res: Extract<ViewToHost, { type: 'start' }> = { type, prompt: value.prompt };
      if (attachments !== undefined) {
        res.attachments = attachments;
      }
      // Strict: only set voice when explicitly true. Anything else (false,
      // undefined, a string, etc.) is simply absent — never a parse failure.
      if (value.voice === true) {
        res.voice = true;
      }
      if (typeof value.queueId === 'string') res.queueId = value.queueId;
      if (value.worktree === true) res.worktree = true;
      const editor = editorAt(value.editor);
      if (editor) res.editor = editor;
      if ('pluginInstructions' in value) {
        const given = value.pluginInstructions;
        if (!Array.isArray(given) || !given.every((g) => isRecord(g) && typeof g.page === 'string' && typeof g.text === 'string')) return null;
        res.pluginInstructions = given.map(({ page, text }) => ({ page, text }));
      }
      return res;
    }
    case 'compact':
      return { type, ...(typeof value.focus === 'string' ? { focus: value.focus } : {}) };
    case 'fetchWindows':
    case 'abort':
      return { type };
    case 'unqueue':
    case 'cancelWake':
      return typeof value.id === 'string' ? { type, id: value.id } : null;
    case 'permission_response': {
      const { id, decision } = value;
      if (typeof id !== 'string') return null;
      if (decision !== 'once' && decision !== 'always' && decision !== 'reject') return null;
      return { type, id, decision };
    }
    case 'selectAgent':
      return typeof value.agentId === 'string' ? { type, agentId: value.agentId } : null;
    case 'selectSession':
    case 'deleteSession':
      return typeof value.sessionId === 'string'
        ? { type, sessionId: value.sessionId, ...optionalString(value, 'agentId') }
        : null;
    case 'archiveSession':
      return typeof value.sessionId === 'string' && typeof value.agentId === 'string' && typeof value.archived === 'boolean'
        ? { type, sessionId: value.sessionId, agentId: value.agentId, archived: value.archived }
        : null;
    case 'createSession':
      return { type, ...optionalString(value, 'agentId'), ...optionalString(value, 'workingDir'), ...(value.coordinator === true ? { coordinator: true } : {}), ...(value.worktree === true ? { worktree: true } : {}) };
    case 'webviewReady':
      return { type };
    case 'getSettingsData':
      return { type };
    case 'saveConfig':
      return isRecord(value.config) ? { type, config: value.config as any } : null;
    case 'saveAgent':
      return isRecord(value.agent) ? { type, agent: value.agent as any } : null;
    case 'deleteAgent':
      return typeof value.agentId === 'string' ? { type, agentId: value.agentId } : null;
    case 'setSupervisor':
      return typeof value.agentId === 'string' && typeof value.on === 'boolean'
        ? { type, agentId: value.agentId, on: value.on }
        : null;
    case 'savePluginSource':
      return isRecord(value.source) ? { type, source: value.source } : null;
    case 'deletePluginSource':
      return typeof value.sourceId === 'string' ? { type, sourceId: value.sourceId } : null;
    case 'refreshPluginSource':
      return typeof value.sourceId === 'string' ? { type, sourceId: value.sourceId } : null;
    case 'setPluginChoice':
      return typeof value.key === 'string' && typeof value.value === 'string'
        ? { type, key: value.key, value: value.value }
        : null;
    case 'setReasoning':
      return typeof value.value === 'string' ? { type, value: value.value } : null;
    case 'setCoordinator':
      return typeof value.on === 'boolean' ? { type, on: value.on } : null;
    case 'fetchReasoning':
      return typeof value.provider === 'string' && typeof value.model === 'string'
        ? { type, provider: value.provider, model: value.model }
        : null;
    case 'setPluginExtensions': {
      const { pluginId, approved } = value;
      if (typeof pluginId !== 'string') return null;
      if (approved === null) return { type, pluginId, approved };
      return Array.isArray(approved) && approved.every((p) => typeof p === 'string')
        ? { type, pluginId, approved }
        : null;
    }
    case 'saveMcpServer':
      return isRecord(value.server) ? { type, server: value.server } : null;
    case 'deleteMcpServer':
      return typeof value.serverId === 'string' ? { type, serverId: value.serverId } : null;
    case 'fetchModels':
      return typeof value.endpoint === 'string'
        ? {
            type,
            ...(value.providerType === 'anthropic' || value.providerType === 'openai-responses'
              ? { providerType: value.providerType }
              : {}),
            ...optionalString(value, 'provider'),
            endpoint: value.endpoint,
            apiKey: typeof value.apiKey === 'string' ? value.apiKey : undefined,
          }
        : null;
    case 'fetchAcpRegistry':
      return { type };
    case 'fetchMcpServerTools':
      return typeof value.serverId === 'string' ? { type, serverId: value.serverId } : null;
    case 'installAcpAgent':
      return typeof value.agentId === 'string' ? { type, agentId: value.agentId } : null;
    case 'fetchVoiceModels':
      return typeof value.endpoint === 'string'
        ? {
            type,
            endpoint: value.endpoint,
            apiKey: typeof value.apiKey === 'string' ? value.apiKey : undefined,
            target: value.target === 'tts' ? 'tts' : undefined,
          }
        : null;
    case 'getTaskRuns':
      return typeof value.taskId === 'string' ? { type, taskId: value.taskId } : null;
    case 'authenticateMcpServer':
      return typeof value.serverId === 'string' ? { type, serverId: value.serverId } : null;
    case 'revokeMcpAuth':
      return typeof value.serverId === 'string' ? { type, serverId: value.serverId } : null;
    case 'watchCycle':
      return isSafeId(value.agentId) && isSafeId(value.sessionId)
        ? { type, agentId: value.agentId, sessionId: value.sessionId }
        : null;
    case 'unwatchCycle':
      return isSafeId(value.sessionId) ? { type, sessionId: value.sessionId } : null;
    case 'runService':
      return typeof value.serviceId === 'string' ? { type, serviceId: value.serviceId } : null;
    case 'watchServiceRun':
      return isSafeId(value.runId) ? { type, runId: value.runId } : null;
    case 'openTerminal':
      return { type };
    case 'terminalResize': {
      const size = sizeOf(value);
      return size && isSafeId(value.id) ? { type, id: value.id, ...size } : null;
    }
    case 'watchTerminal':
    case 'unwatchTerminal':
      return isSafeId(value.id) ? { type, id: value.id } : null;
    case 'closeTerminal':
      return isSafeId(value.id) ? { type, id: value.id, ...(value.force === true ? { force: true } : {}) } : null;
    case 'terminalInput':
      return isSafeId(value.id) && typeof value.data === 'string' ? { type, id: value.id, data: value.data } : null;
    case 'terminalDrawn':
      return isSafeId(value.id) && typeof value.chars === 'number' && value.chars >= 0 ? { type, id: value.id, chars: value.chars } : null;

    default:
      return null;
  }
}

/** Ids that reach the filesystem path of a session file: no separators, no dots. */
function isSafeId(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_-]+$/.test(v);
}

/** Of a terminal: whole numbers a terminal can have. */
function sizeOf({ cols, rows }: Record<string, unknown>): { cols: number; rows: number } | null {
  const fits = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 1000;
  return fits(cols) && fits(rows) ? { cols, rows } : null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}
