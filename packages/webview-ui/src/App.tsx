// Top-level webview component. Owns the chat state (messages + pending
// permission requests) and translates bridge events into UI updates.
//
// Message stream model: a single `assistant` turn from the harness may
// alternate between text chunks and tool calls. We flatten that into a
// linear list of items — assistant-text spans, tool entries (with their
// later-arriving result), and so on — closing the current text span
// every time a tool call comes through so the next chunk starts a fresh
// span. Pending confirms live outside the message list and render as
// ConfirmCard rows at the tail until the user resolves them.

import { serverText } from './server_text.js';
import { CanvasPanel, canvasRequest } from './CanvasPanel.js';
import { newTerminal, type PanelTool, type ToolTab } from './panel_tools.js';
import { TerminalTab } from './TerminalTab.js';
import { CodeAsks, CodeTab } from './CodeTab.js';
import { FileLinksContext, fileFinder } from './file_links.js';
import { codeFiles, forgetCodeFiles, useCodeFiles } from './code_files.js';
import type { Place } from './editor/editor.js';
import type { PlanAnswer } from './CanvasSteps.js';
import { CanvasScreen } from './CanvasScreen.js';
import { clampWidth } from './canvas_state.js';
import { Fragment, useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { localSelectionFor, onAgentSelected, onSelectFailed, resolvePending, type Activation } from './assistant_activation.js';

import type { 
  AgentSummary,
  CanvasSummary, 
  ChatFolder,
  ChatMark, ChatMatch, FinishedTask, OpenTask,
  ChatMessage, 
  ConfirmDecision, 
  HostToView, 
  SupervisorStatus,
  SessionSummary, 
  TerminalSummary,
  ViewToHost, 
  ContextUsage, 
  ModelsResult, 
  RefreshOutcome,
  CaretakerConfig, 
  AgentConfig, 
  PluginsFile, 
  McpServerConfig,
  VoiceClientConfig,
  VoiceCatalogResult,
  AcpRegistryResult,
  PluginPage,
} from './bridge.js';
import type { SlashEntry } from 'caretaker-types';

import { MessageList } from './MessageList.js';
import { PluginFrame } from './PluginFrame.js';
import { ChatAgent, ChatContext, ChatDocker, ChatMode, ChatPlace, ClosedCanvases, PluginSections } from './ChatDetails.js';
import { useNarrow, usePhone } from './use_narrow.js';
import { deliverToolCall, sessionStateOf, type SelectOption } from './plugin_frames.js';
import { compactCommand, meterOf, withCompact } from './compaction_state.js';
import { MeterBar, num, type ContextActions } from './ContextMeter.js';
import { Composer, type ComposerAttachment } from './Composer.js';
import { ConfirmCard } from './ConfirmCard.js';
import { SettingsPanel, type TabId } from './SettingsPanel.js';
import { ProjectsTab } from './ProjectsTab.js';
import { useVoice } from './useVoice.js';
import { MenuIcon, CanvasIcon, ChatIcon, SettingsIcon, ProjectsIcon, WarningIcon, DeleteIcon, PluginIcon, CodeIcon, ShellIcon, ShowPanelIcon } from './icons.js';
import logo from './caretaker_cli.png';
import { UpdateBanner, useUpdateStatus } from './UpdateBanner.js';


export type {
  UserItem,
  AssistantItem,
  ToolItem,
  ThinkingItem,
  NoticeItem,
  CycleItem,
  ChatItem,
  PendingConfirm,
} from './chat_state.js';
import { waitingChats, taskKey, taskMarks, waitingTasks } from './chat_marks.js';
import { closeNotices, newNotices, showNotice } from './chat_notices.js';
import { clickedNotice, onNoticeClick, type NoticeLink } from './notice_link.js';
import { useWindowFocus } from './use_window_focus.js';
import { lastOpenChat, rememberOpenChat } from './open_chat.js';
import { activityOf, chatReducer, initialChatState, localAttachments, type Action, type QueuedMessage, type ChatItem, type PendingConfirm, type State } from './chat_state.js';
import { SetupBanner } from './SetupBanner.js';
import { setupStep } from './setup_step.js';
import { dirLabel, folderOf, lastAgentIn } from './session_groups.js';
import { ChatSidebar, FolderKindIcon, type ChatView, type SidebarActions } from './ChatSidebar.js';
import type { TaskCards } from './task_card.js';
import { ChatBranch } from './ChatBranch.js';
import { ChatWork } from './ChatWork.js';
import { WorktreeControls } from './WorktreeControls.js';
import { NewChatBar } from './NewChatBar.js';
import { useTranslation } from 'react-i18next';
import { setLanguage } from './i18n/index.js';
import { setTheme } from './theme.js';
import { loadThinkingFromBrowser, loadThinkingFromServer } from './thinking_default.js';

interface AppState {
  agents: AgentSummary[];
  sessions: SessionSummary[];
  selectedAgentId: string | null;
  selectedSessionId: string | null;
  chatState: State;
}

const NO_FOLDERS: ChatFolder[] = [];
const CODE_TAB = 'code';

let queueCount = 0;
/** Not crypto.randomUUID, which plain http on a private network does not have. */
const newQueueId = () => `q${Date.now()}-${++queueCount}`;

export interface AppProps {
  postMessage: (msg: ViewToHost) => void;
  layout?: 'compact' | 'sidebar';
  /** Opened by an editor to configure caretaker: only the settings (setup_step.ts). */
  setup?: boolean;
}

/** Read and clear the activation the desktop main process may have left on
 *  the window before this app mounted (first launch with `--assistant`). */
function takeInjectedActivation(): string | null {
  const w = window as unknown as { __caretakerAssistant?: string };
  const id = typeof w.__caretakerAssistant === 'string' ? w.__caretakerAssistant : null;
  delete w.__caretakerAssistant;
  return id;
}

const NO_MARKS: Record<string, ChatMark> = {};
const NO_TASKS: OpenTask[] = [];

export function App({ postMessage, layout = 'compact', setup = false }: AppProps) {
  const { t } = useTranslation();
  const [chatState, dispatch] = useReducer(chatReducer, initialChatState);

  const [agents, setAgents] = useState<AgentSummary[]>([]);
  const [supervisorStatus, setSupervisorStatus] = useState<{ agentId: string; status: SupervisorStatus | null } | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  // Null until the first list. The compact layout has none.
  const [folders, setFolders] = useState<ChatFolder[] | null>(null);
  // Where the conversation not yet started will work, '' for no folder.
  const [newDir, setNewDir] = useState('');
  const [newCoordinator, setNewCoordinator] = useState(false);
  const [newWorktree, setNewWorktree] = useState(false);
  /** The saved conversation that gets a worktree with its next message. */
  const [worktreeNext, setWorktreeNext] = useState<string | null>(null);
  const [agentFilter, setAgentFilter] = useState('');
  const [newProjectDir, setNewProjectDir] = useState<string | undefined>();
  const [showSessions, setShowSessions] = useState(false);
  // Closed groups of the sidebar's conversations, dates and `folder:<key>`, kept in ui-state.json.
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([]);
  const [chatView, setChatView] = useState<ChatView>({ byProject: true, order: 'recent' });
  // Pinned conversations, `<agentId>/<sessionId>`, same file.
  const [pinnedSessions, setPinnedSessions] = useState<string[]>([]);
  const [pendingDelete, setPendingDelete] = useState<{ sessionId: string; agentId?: string; title: string } | null>(null);

  const [activeScreen, setActiveScreen] = useState<'chat' | 'settings' | 'projects' | 'canvas' | `plugin:${string}`>('chat');
  const [settingsTab, setSettingsTab] = useState<TabId | undefined>();
  /** Its form opens with the settings. */
  const [settingsAgent, setSettingsAgent] = useState<string | undefined>();
  const [orchestrationPending, setOrchestrationPending] = useState(0);
  const [marks, setMarks] = useState<Record<string, ChatMark> | null>(null);
  const [openTasks, setOpenTasks] = useState<OpenTask[] | null>(null);
  const [finishedTasks, setFinishedTasks] = useState<FinishedTask[]>([]);
  /** The one the Projects screen opens on, and the one it shows. */
  const [taskToOpen, setTaskToOpen] = useState<Pick<OpenTask, 'id' | 'projectId'> | null>(null);
  /** Changes at each task opened: the screen may be there already, on another. */
  const [taskOpening, setTaskOpening] = useState(0);
  const [shownTask, setShownTask] = useState<string | null>(null);
  /** Whether the settings ask for notifications, as of the last marks. */
  const notify = useRef(false);
  const [settingsData, setSettingsData] = useState<{
    config: CaretakerConfig;
    agents: AgentConfig[];
    pluginsFile: PluginsFile;
    mcpServersFile: { servers: McpServerConfig[] };
    availableTools: string[];
  } | null>(null);
  useEffect(() => {
    if (!settingsData) return;
    setLanguage(settingsData.config.language);
    setTheme(settingsData.config.theme);
  }, [settingsData]);
  const [modelsResult, setModelsResult] = useState<ModelsResult | null>(null);
  const [acpRegistry, setAcpRegistry] = useState<AcpRegistryResult | null>(null);
  const [acpInstall, setAcpInstall] = useState<{
    agentId: string;
    lines: string[];
    result?: { ok: boolean; command?: string; args?: string[]; env?: Record<string, string>; error?: string };
  } | null>(null);
  const [refreshingSourceId, setRefreshingSourceId] = useState<string | null>(null);
  const [refreshOutcome, setRefreshOutcome] = useState<RefreshOutcome | null>(null);
  const [mcpAuthOutcome, setMcpAuthOutcome] = useState<{ serverId: string; ok: boolean; error?: string } | null>(null);
  const [taskRuns, setTaskRuns] = useState<Record<string, any[]>>({});
  const [voiceConfig, setVoiceConfig] = useState<VoiceClientConfig | null>(null);
  // Two catalogue slots keyed by target so a TTS fetch (edge-tts) does not
  // overwrite the STT fetch (Speaches) and vice versa — the bridge echoes
  // `target` back on `voiceModelsFetched` for exactly this.
  const [sttCatalogResult, setSttCatalogResult] = useState<VoiceCatalogResult | null>(null);
  const [ttsCatalogResult, setTtsCatalogResult] = useState<VoiceCatalogResult | null>(null);
  const [pluginPages, setPluginPages] = useState<PluginPage[]>([]);
  // By menu key, by menu key, and by page key: see PluginPage.
  const [pluginOptions, setPluginOptions] = useState<Record<string, SelectOption[]>>({});
  const [pluginChoices, setPluginChoices] = useState<Record<string, string>>({});
  const [pluginInstructions, setPluginInstructions] = useState<Record<string, string>>({});
  const [pluginFiles, setPluginFiles] = useState(0);
  // The open conversation's canvases; those with `open` have a tab.
  const [canvases, setCanvases] = useState<CanvasSummary[]>([]);
  const [activeCanvas, setActiveCanvas] = useState<string | null>(null);
  // Its terminals, and why this computer has none, if so.
  const [terminals, setTerminals] = useState<TerminalSummary[]>([]);
  const [noTerminals, setNoTerminals] = useState<NonNullable<TerminalSummary['error']> | null>(null);
  /** The tab of a tool on screen; null on a canvas or on the details. */
  const [activeTool, setActiveTool] = useState<string | null>(null);
  /** Asked for here: its tab comes to the front when it is there. */
  const openingTool = useRef(false);
  const [busyTerminal, setBusyTerminal] = useState<{ id: string; program: string } | null>(null);
  const terminalsShown = useRef(terminals);
  terminalsShown.current = terminals;
  // The panel beside the chat: on screen or not, and whether on its first tab
  // instead of a canvas. Over the chat in a narrow window, it opens only on request.
  const narrow = useNarrow();
  // On a phone the rail and the list beside it are one menu, closed until asked for.
  const phone = usePhone() && layout === 'sidebar';
  const [menuOpen, setMenuOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(!narrow);
  const panelWanted = useRef(true);
  const [onDetails, setOnDetails] = useState(false);
  /** Counts what the user did with the branch: git is asked again. */
  const [branchWorks, setBranchWorks] = useState(0);
  useEffect(() => setPanelOpen(!narrow && panelWanted.current), [narrow]);
  const [canvasWidth, setCanvasWidth] = useState(38);
  const splitRef = useRef<HTMLDivElement>(null);
  // What the `/` menu offers, with the agent it belongs to.
  const [reasoning, setReasoning] = useState<Omit<Extract<HostToView, { type: 'reasoning' }>, 'type'> | null>(null);
  const [slash, setSlash] = useState<{ agentId: string; entries: SlashEntry[] } | null>(null);
  // What the open conversation waits for to go on by itself.
  const [wakes, setWakes] = useState<Pick<Extract<HostToView, { type: 'wakes' }>, 'wakes' | 'held'> | null>(null);
  const [composerDraft, setComposerDraft] = useState('');
  const [composerFiles, setComposerFiles] = useState<ComposerAttachment[]>([]);
  // Desktop assistant activation in flight (see assistant_activation.ts).
  const [activation, setActivation] = useState<Activation>(null);
  // Agent the server last confirmed via `agentSelected` — the activation gate.
  const [confirmedAgentId, setConfirmedAgentId] = useState<string | null>(null);
  // Activation requested before the agent list arrived (first launch): the
  // desktop main process also leaves it on window.__caretakerAssistant in case
  // this component was not mounted yet when it was injected.
  const [pendingAssistantId, setPendingAssistantId] = useState<string | null>(() => takeInjectedActivation());
  const [composerFocusToken, setComposerFocusToken] = useState(0);


  useEffect(() => {
    postMessage({ type: 'webviewReady' });
    if (setup) postMessage({ type: 'getSettingsData' });
  }, []);

  useEffect(() => {
    function handle(event: MessageEvent<unknown>): void {
      const msg = event.data as HostToView;
      if (!msg || typeof msg !== 'object' || !('type' in msg)) return;
      apply(msg);
    }
    function apply(msg: HostToView, at?: string): void {
      const put = (action: Action) => dispatch({ ...action, at });

      switch (msg.type) {
        case 'ready':
          return;
        case 'agentsLoaded':
          setAgents(msg.agents);
          // Don't auto-select - let user choose
          return;
        case 'sessionsLoaded':
          setSessions(msg.sessions);
          if (msg.folders) setFolders(msg.folders);
          return;
        case 'chatMarks':
          setMarks(msg.marks);
          notify.current = msg.notify;
          return;
        case 'openTasks':
          setOpenTasks(msg.tasks);
          setFinishedTasks(msg.finished ?? []);
          return;
        case 'sessionCreated':
          setSelectedSessionId((open) => open ?? msg.sessionId);
          return;
        case 'sessionLoaded':
          put({ kind: 'load-history', messages: msg.messages, streaming: !!msg.live });
          msg.live?.forEach((event) => apply(event.msg, event.at));
          return;
        case 'userMessage':
          put({ kind: 'send-user', text: msg.prompt, attachments: localAttachments(msg.attachments) });
          return;
        case 'wake':
          put({ kind: 'wake', events: msg.events });
          return;
        case 'wakes':
          setWakes(msg);
          return;
        case 'queued': {
          const { id, prompt, attachments } = msg.message;
          put({ kind: 'queue-add', message: { id, text: prompt, attachments } });
          return;
        }
        case 'permission_resolved':
          put({ kind: 'permission-resolved', id: msg.id });
          return;
        case 'model':
          put({ kind: 'model', model: msg.model });
          return;
        case 'chunk':
          put({ kind: 'append-chunk', text: msg.text });
          return;
        case 'thinking':
          put({ kind: 'append-thinking', text: msg.text });
          return;
        case 'tool_draft':
          put({ kind: 'tool-draft', draft: msg });
          return;
        case 'canvasesLoaded':
          setCanvases(msg.canvases);
          if (msg.show) {
            // Not from under the hands of who is typing in a terminal.
            if (!document.activeElement?.closest('.terminal-tab, .code-tab')) setActiveTool(null);
            setActiveCanvas(msg.show);
            setOnDetails(false);
            setPanelOpen(true);
          }
          return;
        case 'terminalsLoaded': {
          const opened = openingTool.current ? newTerminal(terminalsShown.current, msg.terminals) : undefined;
          if (opened) {
            openingTool.current = false;
            setActiveTool(opened);
          }
          setTerminals(msg.terminals);
          setNoTerminals(msg.unavailable ?? null);
          return;
        }
        case 'terminalBusy':
          setBusyTerminal({ id: msg.id, program: msg.program });
          return;
        case 'tool_call':
          put({ kind: 'tool-call', id: msg.id, name: msg.name, args: msg.args });
          return;
        case 'tool_result':
          put({ kind: 'tool-result', id: msg.id, content: msg.content });
          return;
        case 'permission_request':
          put({
            kind: 'permission-request',
            id: msg.id,
            toolName: msg.toolName,
            args: msg.args,
            supervisor: msg.supervisor,
          });
          return;
        case 'supervisorStatus':
          setSupervisorStatus({ agentId: msg.agentId, status: msg.status });
          return;
        case 'supervising':
          put({ kind: 'supervising', tool: msg.tool });
          return;
        case 'preparing':
          put({ kind: 'preparing', command: msg.command });
          return;
        case 'supervised':
          put({ kind: 'supervised', id: msg.id, approval: msg.approval });
          return;
        case 'done':
          put({ kind: 'done' });
          return;
        case 'error':
          put({ kind: 'error', text: serverText(msg.message, msg) });
          // A refused agent switch (e.g. missing provider) never gets its
          // `agentSelected`; drop a waiting assistant activation.
          setActivation(onSelectFailed);
          return;
        case 'queueSent':
          put({ kind: 'queue-sent', ids: msg.ids });
          return;
        case 'queueReturned':
          put({ kind: 'queue-returned', ids: msg.ids });
          return;
        case 'queueRemoved':
          put({ kind: 'queue-removed', id: msg.id });
          return;
        case 'compaction':
          put({ kind: 'compaction', event: msg.event });
          return;
        case 'contextUsage':
          put({ kind: 'context-usage', usage: msg.usage });
          return;
        case 'settingsDataLoaded':
          setSettingsData({
            config: msg.config,
            agents: msg.agents,
            pluginsFile: msg.pluginsFile,
            mcpServersFile: msg.mcpServersFile,
            availableTools: msg.availableTools,
          });
          return;
        case 'modelsFetched':
          setModelsResult(msg.result);
          return;
        case 'acpRegistryFetched':
          setAcpRegistry(msg.result);
          return;
        case 'acpInstallProgress':
          setAcpInstall((prev) =>
            prev && prev.agentId === msg.agentId
              ? { ...prev, lines: [...prev.lines, msg.line] }
              : { agentId: msg.agentId, lines: [msg.line] },
          );
          return;
        case 'acpInstallResult':
          setAcpInstall((prev) => ({
            agentId: msg.agentId,
            lines: prev?.agentId === msg.agentId ? prev.lines : [],
            result: { ok: msg.ok, command: msg.command, args: msg.args, env: msg.env, error: msg.error },
          }));
          return;
        case 'voiceModelsFetched':
          if (msg.target === 'tts') setTtsCatalogResult(msg.result);
          else setSttCatalogResult(msg.result);
          return;
        case 'pluginPagesLoaded':
          // Kept as it is when nothing changed, so that the pages are not told anew.
          setPluginPages((prev) => (JSON.stringify(prev) === JSON.stringify(msg.pages) ? prev : msg.pages));
          return;
        case 'pluginChoices':
          setPluginChoices(msg.choices);
          return;
        case 'pluginToolCall':
          deliverToolCall(msg.page, msg.tool, msg.args);
          return;
        case 'refreshingPlugin':
          setRefreshingSourceId(msg.sourceId);
          setRefreshOutcome(null);
          return;
        case 'refreshPluginOutcome':
          setRefreshingSourceId(null);
          setRefreshOutcome(msg.outcome);
          return;
        case 'mcpAuthOutcome':
          setMcpAuthOutcome({ serverId: msg.serverId, ok: msg.ok, error: msg.error });
          return;
        case 'taskRunsLoaded':
          setTaskRuns((prev) => ({ ...prev, [msg.taskId]: msg.runs }));
          return;
        case 'voiceConfig':
          setVoiceConfig(msg.voice);
          return;
        case 'assistantActivate':
          takeInjectedActivation();
          setPendingAssistantId(msg.agentId);
          return;
        case 'reasoning':
          setReasoning({ levels: msg.levels, current: msg.current, chosen: msg.chosen });
          return;
        case 'slashEntriesLoaded':
          setSlash({ agentId: msg.agentId, entries: msg.entries });
          return;
        case 'agentSelected':
          setConfirmedAgentId(msg.agentId);
          setActivation((cur) => onAgentSelected(cur, msg.agentId));
          return;
      }
    }
    window.addEventListener('message', handle);
    return () => window.removeEventListener('message', handle);
  }, [selectedAgentId, agents]);

  const voice = useVoice({
    voice: voiceConfig,
    chatStatus: chatState.status,
    pendingConfirmCount: chatState.pendingConfirms.length,
    items: chatState.items,
    onTranscript: (text, mode) => {
      if (mode === 'conversation') onSend(text, undefined, true);
      else setComposerDraft((draft) => (draft ? `${draft} ${text}` : text));
    },
  });


  const { entries: slashEntries, ours: ownCompact } = withCompact(
    slash && slash.agentId === selectedAgentId ? slash.entries : undefined,
    chatState.contextUsage,
    { description: t('compaction.command'), argumentHint: t('compaction.commandHint') },
  );
  const contextActions: ContextActions = {
    compact: chatState.contextUsage?.compaction?.now
      ? () => postMessage({ type: 'compact' })
      : // An external agent that has a command for it.
        chatState.contextUsage?.compaction?.mode === 'agent' && slashEntries?.some((e) => e.name === 'compact')
        ? () => onSend('/compact')
        : undefined,
    busy: chatState.status === 'streaming',
    change: (of) => {
      setSettingsTab(of === 'agent' ? 'agents' : 'general');
      setSettingsAgent(of === 'agent' ? (selectedAgentId ?? undefined) : undefined);
      setActiveScreen('settings');
      postMessage({ type: 'getSettingsData' });
    },
  };

  const onSend = (
    text: string,
    attachments?: Array<{ name: string; mime: string; base64: string }>,
    voice?: boolean,
  ): boolean | void => {
    const trimmed = text.trim();
    if (!trimmed && (!attachments || attachments.length === 0)) return;

    const focus = ownCompact ? compactCommand(trimmed) : null;
    if (focus !== null) {
      // It stays in the box until the agent has finished.
      if (chatState.status === 'streaming') return false;
      postMessage({ type: 'compact', ...(focus ? { focus } : {}) });
      return;
    }


    const msg: Extract<ViewToHost, { type: 'start' }> = { type: 'start', prompt: trimmed, attachments };
    if (chatState.status === 'streaming') {
      msg.queueId = newQueueId();
      dispatch({ kind: 'queue-add', message: { id: msg.queueId, text: trimmed, attachments } });
    } else {
      dispatch({ kind: 'send-user', text: trimmed, attachments: localAttachments(attachments) });
    }
    if (voice) msg.voice = true;
    if (wantsWorktree) msg.worktree = true;
    if (openFile && tellOpenFile) msg.editor = openFile;
    const instructions = pluginPages
      .filter((page) => pluginInstructions[page.key]?.trim())
      .map((page) => ({ page: page.key, text: pluginInstructions[page.key] }));
    if (instructions.length > 0) msg.pluginInstructions = instructions;
    postMessage(msg);
  };

  const onConfirm = useCallback((id: string, decision: ConfirmDecision): void => {
    dispatch({ kind: 'permission-resolved', id });
    postMessage({ type: 'permission_response', id, decision });
    // The button that had the focus is gone.
    setComposerFocusToken((t) => t + 1);
  }, [postMessage]);

  const onAbort = (): void => {
    postMessage({ type: 'abort' });
    setComposerFocusToken((t) => t + 1);
  };

  // Shown at once; the server saves it and sends the agents again.
  const onSetSupervisor = (agentId: string, on: boolean): void => {
    setAgents((prev) => prev.map((a) => (a.id === agentId ? { ...a, supervisor: on } : a)));
    postMessage({ type: 'setSupervisor', agentId, on });
  };

  // Shown at once; the server saves it and tells every window.
  const onSetReasoning = (value: string): void => {
    setReasoning((prev) => prev && { ...prev, chosen: value });
    postMessage({ type: 'setReasoning', value });
  };

  /** The same. */
  const onSetCoordinator = (on: boolean): void => {
    setSessions((prev) => prev.map((s) => (s.id === selectedSessionId ? { ...s, coordinator: on } : s)));
    postMessage({ type: 'setCoordinator', on });
    setComposerFocusToken((t) => t + 1);
  };

  const onUnqueue = (id: string): void => postMessage({ type: 'unqueue', id });

  // Messages that were not sent go back in front of what is being written.
  const returned: QueuedMessage[] = chatState.returned;
  useEffect(() => {
    if (returned.length === 0) return;
    setComposerDraft((draft) => [...returned.map((m) => m.text), draft].filter(Boolean).join('\n\n'));
    setComposerFiles((files) => [...returned.flatMap((m) => m.attachments ?? []), ...files]);
    dispatch({ kind: 'returned-taken' });
  }, [returned]);

  // Stable identity so MessageList's memo actually bails out while typing.
  const confirmCards = useMemo(
    () => chatState.pendingConfirms.map((p) => <ConfirmCard key={p.id} pending={p} onDecide={onConfirm} />),
    [chatState.pendingConfirms, onConfirm],
  );

  // Another conversation: its own canvases arrive, before the details if any is open.
  const leaveCanvases = (): void => {
    setCanvases([]);
    setTerminals([]);
    setActiveTool(null);
    setBusyTerminal(null);
    openingTool.current = false;
    setOnDetails(false);
    if (narrow) setPanelOpen(false);
  };

  /** By the user, who finds it so again. */
  const showPanel = (open: boolean): void => {
    setPanelOpen(open);
    if (narrow) return;
    panelWanted.current = open;
    void fetch('/api/ui-state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatPanelOpen: open }),
    }).catch(() => {});
  };

  // Stable, as MessageList needs. The new list comes from the server.
  const onOpenCanvas = useCallback((id: string): void => {
    setActiveTool(null);
    setActiveCanvas(id);
    setOnDetails(false);
    setPanelOpen(true);
    void canvasRequest(id, 'PATCH', { open: true });
  }, []);

  // A yes or a no is marked first, for the version on screen: the message
  // follows only if that is still the one. It names the plan by its id, because
  // the name is the agent's and this is the user's word.
  const onAnswerPlan = async (plan: CanvasSummary, answer: PlanAnswer, notes: string): Promise<boolean> => {
    if (answer !== 'change') {
      const res = await fetch(`/api/canvases/${plan.id}/answer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: plan.revision, answer: answer === 'approve' ? 'given' : 'discarded' }),
      }).catch(() => null);
      if (!res?.ok) return false;
    }
    onSend([t(`canvas.answer.${answer}`, { id: plan.id }), notes.trim()].filter(Boolean).join('\n\n'));
    return true;
  };

  const saveCanvasWidth = (width: number): void => {
    void fetch('/api/ui-state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ canvasWidth: width }),
    }).catch(() => {});
  };
  const resizeCanvas = (percent: number): number => {
    const width = clampWidth(percent, splitRef.current?.clientWidth ?? 0);
    setCanvasWidth(width);
    return width;
  };

  const ownDir = (agentId: string): string => agents.find((a) => a.id === agentId)?.workingDir ?? '';

  /** A new conversation of `agentId` in `dir`, on screen and on the server. */
  const startNew = (dir: string, agentId: string, how: { coordinator?: boolean; worktree?: boolean } = {}): void => {
    const coordinator = !!how.coordinator && !!folderOf(dir, folders ?? NO_FOLDERS).project;
    setSelectedAgentId(agentId);
    setNewDir(dir);
    const worktree = !!how.worktree && !coordinator;
    setNewCoordinator(coordinator);
    setNewWorktree(worktree);
    setSelectedSessionId(null);
    postMessage({ type: 'createSession', agentId, workingDir: dir, coordinator, worktree });
    leaveCanvases();
    dispatch({ kind: 'clear' });
  };

  const onSelectAgent = (agentId: string): void => {
    if (!agentId) return; // Ignore empty selection
    setSelectedAgentId(agentId);
    setSelectedSessionId(null);
    setNewDir(ownDir(agentId));
    setNewCoordinator(false);
    setNewWorktree(false);
    setShowSessions(false);
    postMessage({ type: 'selectAgent', agentId });
    leaveCanvases();
    // Clear chat state when switching agent
    dispatch({ kind: 'clear' });
  };

  useEffect(() => {
    if (layout !== 'sidebar') {
      loadThinkingFromBrowser();
      return;
    }
    void fetch('/api/ui-state')
      .then((res) => (res.ok ? res.json() : {}))
      .then(({ collapsedSessionGroups, pinnedSessions, thinkingOpen, canvasWidth: savedWidth, chatPanelOpen, ...saved }: Record<string, unknown>) => {
        setChatView({
          byProject: saved.groupChatsByProject !== false,
          order: saved.chatProjectOrder === 'name' ? 'name' : 'recent',
        });
        loadThinkingFromServer(thinkingOpen);
        if (Array.isArray(collapsedSessionGroups)) setCollapsedGroups(collapsedSessionGroups);
        if (typeof savedWidth === 'number') setCanvasWidth(savedWidth);
        setTellOpenFile(saved.tellOpenFile !== false);
        if (chatPanelOpen === false) {
          panelWanted.current = false;
          setPanelOpen(false);
        }
        if (Array.isArray(pinnedSessions)) setPinnedSessions(pinnedSessions);
      })
      .catch(() => {});
  }, [layout]);

  const [tellOpenFile, setTellOpenFile] = useState(true);

  const onToggleSessionGroup = (id: string): void => {
    const next = collapsedGroups.includes(id) ? collapsedGroups.filter((g) => g !== id) : [...collapsedGroups, id];
    setCollapsedGroups(next);
    void fetch('/api/ui-state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ collapsedSessionGroups: next }),
    }).catch(() => {});
  };

  const onArrangeChats = (view: ChatView): void => {
    setChatView(view);
    void fetch('/api/ui-state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ groupChatsByProject: view.byProject, chatProjectOrder: view.order }),
    }).catch(() => {});
  };

  const onTogglePin = ({ id: sessionId, agentId }: SessionSummary): void => {
    const key = `${agentId}/${sessionId}`;
    const pinned = !pinnedSessions.includes(key);
    setPinnedSessions(pinned ? [...pinnedSessions, key] : pinnedSessions.filter((k) => k !== key));
    void fetch('/api/ui-state/pin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId, sessionId, pinned }),
    }).catch(() => {});
  };

  /** The message a search result opens at. */
  const [goTo, setGoTo] = useState<ChatMatch | null>(null);

  const onSelectSession = (sessionId: string, agentId?: string): void => {
    setSelectedSessionId(sessionId);
    if (agentId) setSelectedAgentId(agentId);
    setShowSessions(false);
    postMessage({ type: 'selectSession', sessionId, agentId });
    leaveCanvases();
    // Clear chat state when switching session
    dispatch({ kind: 'clear' });
  };

  const onCreateSession = (): void => {
    setSelectedSessionId(null);
    setShowSessions(false);
    postMessage({ type: 'createSession' });
    leaveCanvases();
    // Clear chat state when creating new session
    dispatch({ kind: 'clear' });
  };

  const openSession = selectedSessionId
    ? sessions.find((s) => s.id === selectedSessionId && s.agentId === selectedAgentId)
    : undefined;
  /** Where the conversation on screen works, or will. */
  const openDir = openSession?.dir ?? newDir;
  /** Where its files are now. */
  const filesDir = openSession?.worktree?.dir ?? openDir;
  const code = layout === 'sidebar' && openSession?.agentId && filesDir ? codeFiles(openSession.agentId, openSession.id, filesDir) : null;
  useCodeFiles(code);
  useEffect(() => code?.moveTo(filesDir), [code, filesDir]);
  /** While the editor is the panel's tab; on a phone the panel is closed to write. */
  const openFile = activeTool === CODE_TAB && (panelOpen || narrow) ? (code?.at ?? null) : null;
  const onTellOpenFile = (told: boolean): void => {
    setTellOpenFile(told);
    void fetch('/api/ui-state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tellOpenFile: told }),
    }).catch(() => {});
  };
  const [codeWide, setCodeWide] = useState(false);
  const onOpenFile = useCallback(
    (path: string, place?: Place): void => {
      if (!code) return;
      if (!code.open) code.setOpen(true);
      setActiveTool(CODE_TAB);
      setPanelOpen(true);
      void code.show(path, place, window.matchMedia('(max-width: 800px)').matches);
    },
    [code],
  );
  const atWork = chatState.status === 'streaming';
  useEffect(() => {
    if (code && !atWork) void code.loadNames();
  }, [code, filesDir, atWork]);
  const names = code?.names;
  const fileLinks = useMemo(() => (names ? { find: fileFinder(names, filesDir), open: onOpenFile } : null), [names, filesDir, onOpenFile]);
  const wantsWorktree = worktreeNext !== null && worktreeNext === selectedSessionId && !openSession?.worktree;
  // Once it has one, going back to the folder must not ask for another.
  const nextDone = sessions.some((s) => s.id === worktreeNext && s.worktree);
  useEffect(() => {
    if (nextDone) setWorktreeNext(null);
  }, [nextDone]);
  const coordinates = openSession ? !!openSession.coordinator : newCoordinator;
  /** Also when it no longer coordinates: its tasks go on. */
  const hasTaskCards = coordinates || openSession?.coordinator !== undefined;

  /** Proposes the folder in use and the agent that last wrote there. */
  const onNewChat = (dir = openDir): void => {
    const last = lastAgentIn(folderOf(dir, folders ?? NO_FOLDERS).key, sessions);
    const agentId = agentFilter || last || selectedAgentId || agents[0]?.id;
    if (!agentId) return;
    setActivation(null);
    startNew(dir, agentId);
    setComposerFocusToken((t) => t + 1);
  };

  // The web GUI opens on the conversation this window had before a reload or a
  // lost connection, else on a new one where the last one was.
  // A click on a notification comes first.
  const [clicked] = useState(() => (layout === 'sidebar' ? clickedNotice() : null));
  const [before] = useState(() => (layout === 'sidebar' ? (clicked && !clicked.projectId ? clicked.id : lastOpenChat()) : null));
  useEffect(() => {
    if (layout === 'sidebar') rememberOpenChat(selectedSessionId);
  }, [layout, selectedSessionId]);
  useEffect(() => {
    if (!folders || selectedAgentId || agents.length === 0 || activation || pendingAssistantId) return;
    const open = before && sessions.find((s) => s.id === before && agents.some((a) => a.id === s.agentId));
    if (open) {
      onSelectSession(open.id, open.agentId);
      return;
    }
    const last = sessions.find((s) => agents.some((a) => a.id === s.agentId));
    const agentId = last?.agentId ?? agents[0].id;
    const missing = last && folders.find((f) => f.key === last.folder)?.missing;
    startNew(last && !missing ? last.dir ?? '' : ownDir(agentId), agentId);
  }, [folders, agents, selectedAgentId, activation, pendingAssistantId]);

  const onDeleteSession = (sessionId: string, title: string, agentId?: string): void => {
    // VSCode webviews disable window.confirm(); use an inline confirmation
    // card instead so the feature works in both the web app and the sidebar.
    setPendingDelete({ sessionId, title, agentId });
  };

  const confirmDeleteSession = (): void => {
    if (!pendingDelete) return;
    const { sessionId, agentId } = pendingDelete;
    if (selectedSessionId === sessionId) {
      setSelectedSessionId(null);
      dispatch({ kind: 'clear' });
    }
    postMessage({ type: 'deleteSession', sessionId, agentId });
    forgetCodeFiles(sessionId);
    // The server is on a new conversation of its own: say where it works.
    if (selectedSessionId === sessionId && folders && selectedAgentId) startNew(openDir, selectedAgentId);
    setPendingDelete(null);
  };

  const cancelDeleteSession = (): void => {
    setPendingDelete(null);
  };

  // Dismiss the delete confirmation dialog on Escape (parity with the old
  // window.confirm() behavior). Also dismiss on overlay click.
  useEffect(() => {
    if (!pendingDelete) return;
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        setPendingDelete(null);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pendingDelete]);

  const onToggleSessions = (): void => {
    if (selectedAgentId) {
      setShowSessions(!showSessions);
    }
  };

  // Close sessions dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as HTMLElement;
      if (showSessions && !target.closest('.app__sessions-dropdown')) {
        setShowSessions(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showSessions]);

  // Desktop assistant: turn a pending request into an activation once the
  // agent list is known; post the switch only for a new wait (a repeated press
  // returns the same activation object and must not re-post).
  useEffect(() => {
    if (!pendingAssistantId) return;
    const r = resolvePending(pendingAssistantId, confirmedAgentId, agents.map((a) => a.id), activation);
    setPendingAssistantId(r.pending);
    if (r.pending || r.activation === activation) return;
    setActiveScreen('chat');
    if (r.activation?.step === 'awaiting-agent') onSelectAgent(r.activation.agentId);
    setActivation(r.activation);
  }, [pendingAssistantId, agents]);

  // Desktop assistant: once the agent is current, start a fresh session and
  // either open the mic in conversation mode or focus the composer.
  useEffect(() => {
    if (activation?.step !== 'open') return;
    // Show the agent the server is already on (boot auto-select) without
    // re-posting selectAgent.
    const adopt = localSelectionFor(activation, selectedAgentId);
    if (adopt) {
      setSelectedAgentId(adopt);
    }
    startNew(ownDir(activation.agentId), activation.agentId);
    if (voice.available) {
      voice.setMode('conversation');
      setActivation({ ...activation, step: 'mic' });
    } else {
      setComposerFocusToken((t) => t + 1);
      setActivation(null);
    }
  }, [activation]);

  // Toggle only after the mode change has landed and capture is idle — two
  // synchronous calls would race the hook's state.
  useEffect(() => {
    if (activation?.step !== 'mic') return;
    if (voice.mode !== 'conversation' || voice.phase !== 'idle') return;
    voice.toggle();
    setActivation(null);
  }, [activation, voice.mode, voice.phase]);

  const onPluginOptions = useCallback((key: string, options: SelectOption[]) => {
    setPluginOptions((prev) => ({ ...prev, [key]: options }));
  }, []);
  const onPluginInstructions = useCallback((page: string, text: string) => {
    setPluginInstructions((prev) => (prev[page] === text ? prev : { ...prev, [page]: text }));
  }, []);
  const onPluginFilesChanged = useCallback(() => setPluginFiles((n) => n + 1), []);
  // An agent may have changed those files in its turn, and other programs while
  // the user was away.
  useEffect(onPluginFilesChanged, [chatState.status, onPluginFilesChanged]);
  useEffect(() => {
    window.addEventListener('focus', onPluginFilesChanged);
    return () => window.removeEventListener('focus', onPluginFilesChanged);
  }, [onPluginFilesChanged]);
  const canvasTabs = canvases.filter((c) => c.open);
  const toolShown = activeTool === CODE_TAB ? !!code?.open : terminals.some((term) => term.id === activeTool);
  const detailsShown = !toolShown && (onDetails || canvasTabs.length === 0);
  /** The plugins' pages in the panel can be seen. */
  const panelShown = panelOpen && detailsShown;
  const pluginFrame = (page: PluginPage, className: string) => (
    <PluginFrame
      key={`${page.key} ${page.src}`}
      page={page}
      className={className}
      sessionState={sessionStateOf(chatState)}
      options={pluginOptions}
      choices={pluginChoices}
      filesVersion={pluginFiles}
      panelOpen={panelShown}
      onOptions={onPluginOptions}
      onInstructions={onPluginInstructions}
      onFilesChanged={onPluginFilesChanged}
    />
  );
  const pluginViews = pluginPages.filter((page) => page.point === 'ui.view');

  // While the agent works, messages are queued (see onSend).
  const composerDisabled = !selectedAgentId;

  const selectedAgentName = agents.find((a) => a.id === selectedAgentId)?.name;
  const activeAgent = agents.find((a) => a.id === selectedAgentId);

  // Stable for ChatSidebar's memo, always calling the latest ones.
  const sidebar = useRef<SidebarActions>(null!);
  sidebar.current = {
    open: (session, match) => {
      setMenuOpen(false);
      setActivation(null);
      onSelectSession(session.id, session.agentId);
      setGoTo(match ?? null);
    },
    openTask: (task) => {
      setMenuOpen(false);
      openScreen('projects');
      setTaskToOpen(task);
      setTaskOpening((n) => n + 1);
    },
    create: (dir) => {
      setMenuOpen(false);
      onNewChat(dir);
    },
    remove: (session) => onDeleteSession(session.id, session.title, session.agentId),
    pin: onTogglePin,
    archive: (session, archived) => postMessage({ type: 'archiveSession', sessionId: session.id, agentId: session.agentId!, archived }),
    toggle: onToggleSessionGroup,
    filter: setAgentFilter,
    arrange: onArrangeChats,
    register: (dir) => {
      setMenuOpen(false);
      openScreen('settings', 'projects');
      setNewProjectDir(dir);
    },
  };
  const sidebarActions = useMemo<SidebarActions>(
    () => ({
      open: (s, match) => sidebar.current.open(s, match),
      openTask: (task) => sidebar.current.openTask(task),
      create: (dir) => sidebar.current.create(dir),
      remove: (s) => sidebar.current.remove(s),
      pin: (s) => sidebar.current.pin(s),
      archive: (s, archived) => sidebar.current.archive(s, archived),
      toggle: (id) => sidebar.current.toggle(id),
      filter: (id) => sidebar.current.filter(id),
      arrange: (view) => sidebar.current.arrange(view),
      register: (dir) => sidebar.current.register(dir),
    }),
    [],
  );

  const taskCards = useMemo<TaskCards | undefined>(() => {
    if (!hasTaskCards || !openTasks) return undefined;
    return {
      tasks: openTasks,
      finished: finishedTasks,
      open: (id) => {
        const task = [...openTasks, ...finishedTasks].find((one) => one.id === id);
        if (task) sidebar.current.openTask(task);
      },
    };
  }, [hasTaskCards, openTasks, finishedTasks]);

  const openScreen = (screen: typeof activeScreen, tab?: TabId) => {
    setNewProjectDir(undefined);
    setTaskToOpen(null);
    setActiveScreen(screen);
    setSettingsTab(tab);
    if (screen === 'settings') postMessage({ type: 'getSettingsData' });
  };

  // ponytail: polls the whole status for one number; move to a ws push if the payload grows.
  useEffect(() => {
    if (layout !== 'sidebar') return;
    let cancelled = false;
    const pollPending = async () => {
      try {
        const res = await fetch('/api/orchestrator');
        if (!res.ok) {
          if (!cancelled) setOrchestrationPending(0);
          return;
        }
        const data = (await res.json()) as { pending?: unknown };
        if (!cancelled) {
          setOrchestrationPending(typeof data.pending === 'number' ? data.pending : 0);
        }
      } catch {
        if (!cancelled) setOrchestrationPending(0);
      }
    };
    void pollPending();
    const timer = setInterval(() => {
      void pollPending();
    }, 15_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [layout]);

  const [updateStatus, setUpdateStatus] = useUpdateStatus(layout === 'sidebar');
  // Every sidebar-layout screen renders through this, so the banner keeps its
  // place (and its state) in the tree when the user switches screens.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  /** With a title, a phone gets a bar with it and the menu's button; the chat has both in its own header. */
  const withShell = (content: ReactNode, title?: string) => (
    <div className={`app-shell${phone ? ' app-shell--phone' : ''}${menuOpen ? ' app-shell--menu' : ''}`}>
      <UpdateBanner status={updateStatus} setStatus={setUpdateStatus} />
      {phone && title && (
        <header className="app__phone-bar">
          {menuButton}
          <h2>{title}</h2>
        </header>
      )}
      {content}
      {phone && menuOpen && <div className="app__menu-scrim" onClick={() => setMenuOpen(false)} />}
    </div>
  );

  // The server needs it to tell what is read. Not in VSCode, which has no marks.
  const focused = useWindowFocus();
  const looking = focused && activeScreen === 'chat';
  useEffect(() => {
    if (layout === 'sidebar') postMessage({ type: 'looking', on: looking });
  }, [layout, looking]);
  const waiting = waitingChats(sessions, marks ?? NO_MARKS, looking ? selectedSessionId : null) + waitingTasks(openTasks ?? NO_TASKS);
  useEffect(() => {
    if (layout === 'sidebar') document.title = waiting > 0 ? `(${waiting}) Caretaker` : 'Caretaker';
  }, [layout, waiting]);

  // A finished task is read once it is on screen.
  const readingTask = focused && !!openTasks?.some((task) => task.id === shownTask && task.mark === 'unread');
  useEffect(() => {
    if (readingTask && shownTask) postMessage({ type: 'readTask', taskId: shownTask });
  }, [readingTask, shownTask]);

  // What was marked when the page opened is no news.
  const marksBefore = useRef<Record<string, ChatMark> | null>(null);
  useEffect(() => {
    if (!marks || !openTasks || layout !== 'sidebar') return;
    const before = marksBefore.current;
    const now = { ...marks, ...taskMarks(openTasks) };
    marksBefore.current = now;
    closeNotices(now);
    if (!before || !notify.current) return;
    const seen = looking ? selectedSessionId : focused && shownTask ? taskKey(shownTask) : null;
    for (const { id, mark } of newNotices(before, now, seen)) {
      const task = openTasks.find((one) => taskKey(one.id) === id);
      if (task) {
        const body = t(task.mark === 'confirm' ? 'chat.taskBlocked' : 'chat.taskDone');
        showNotice(id, task.title, task.reason ? `${body}: ${task.reason}` : body, () => sidebar.current.openTask(task));
        continue;
      }
      const chat = sessions.find((s) => s.id === id);
      showNotice(id, chat?.title ?? 'Caretaker', t(`chat.marks.${mark}`), () => openNotice.current(id));
    }
    // Only the marks bring news: the rest is read as it is when they come.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marks, openTasks]);
  const openNotice = useRef((_id: string) => {});
  openNotice.current = (id) => {
    setActiveScreen('chat');
    if (id !== selectedSessionId) onSelectSession(id, sessions.find((s) => s.id === id)?.agentId);
  };
  const openClicked = useRef((_link: NoticeLink) => {});
  openClicked.current = ({ id, projectId }) => {
    if (projectId) sidebar.current.openTask({ id: id.replace(/^task:/, ''), projectId });
    else openNotice.current(id);
  };
  useEffect(() => {
    if (layout !== 'sidebar') return;
    if (clicked?.projectId) openClicked.current(clicked);
    return onNoticeClick((link) => openClicked.current(link));
  }, [layout, clicked]);

  // Persistent nav rail for the sidebar layout (web/desktop). Projects is
  // scheduler-driven, so — like the Services settings tab — it never shows in
  // the compact/VSCode surface, which keeps its header buttons instead.
  const navItems = [
    { id: 'chat' as const, label: t('nav.chat'), Icon: ChatIcon },
    { id: 'projects' as const, label: t('nav.projects'), Icon: ProjectsIcon },
    { id: 'canvas' as const, label: t('nav.canvas'), Icon: CanvasIcon },
    ...pluginViews.map((page) => ({ id: `plugin:${page.key}` as const, label: page.label ?? page.plugin, Icon: PluginIcon })),
    { id: 'settings' as const, label: t('nav.settings'), Icon: SettingsIcon },
  ];
  const menuCount = waiting + orchestrationPending;
  const menuButton = phone && (
    <button
      className="app__chat-header-btn app__menu-btn"
      aria-label={t('nav.menu')}
      aria-expanded={menuOpen}
      onClick={() => setMenuOpen(true)}
    >
      <MenuIcon size={20} />
      {menuCount > 0 && <span className="app__nav-badge">{menuCount}</span>}
    </button>
  );
  const navRail = (
    <nav className="app__nav">
      <img src={logo} alt="Caretaker" className="app__logo app__nav-logo" />
      {navItems.map(({ id, label, Icon }) => (
        <button
          key={id}
          className={`app__nav-btn ${activeScreen === id ? 'app__nav-btn--active' : ''}`}
          onClick={() => {
            // It stays open on a screen that has a list of its own to choose from.
            if (id === activeScreen || !(id === 'chat' || id === 'canvas' || id === 'settings')) setMenuOpen(false);
            openScreen(id);
          }}
          title={label}
        >
          <Icon size={18} />
          <span>{label}</span>
          {id === 'chat' && waiting > 0 && (
            <span className="app__nav-badge" title={t('chat.waiting', { count: waiting })}>{waiting}</span>
          )}
          {id === 'settings' && orchestrationPending > 0 && (
            <span className="app__nav-badge">{orchestrationPending}</span>
          )}
        </button>
      ))}
      {updateStatus && (
        <div className="app__nav-version" title={`Caretaker ${updateStatus.current}`}>
          v{updateStatus.current}
        </div>
      )}
    </nav>
  );

  if (activeScreen === 'projects' && layout === 'sidebar') {
    return withShell(
      <div className="app app--with-sidebar">
        {navRail}
        <div className="app__screen">
          <ProjectsTab
            key={taskOpening}
            agents={agents}
            sessions={sessions}
            onOpenChat={(chat) => {
              // The one left on screen is still there, as it was.
              if (chat.id !== selectedSessionId) sidebar.current.open(chat);
              openScreen('chat');
            }}
            open={taskToOpen}
            onShowTask={setShownTask}
            onOpenSettings={() => openScreen('settings', 'projects')} postMessage={postMessage} />
        </div>
      </div>,
      t('nav.projects'),
    );
  }

  if (activeScreen === 'canvas' && layout === 'sidebar') {
    return withShell(
      <div className="app app--with-sidebar">
        {navRail}
        <div className="app__screen"><CanvasScreen onPick={() => setMenuOpen(false)} /></div>
      </div>,
      t('nav.canvas'),
    );
  }

  // One that was turned off in the meantime leaves the chat on screen.
  const openView = pluginViews.find((page) => activeScreen === `plugin:${page.key}`);
  if (openView && layout === 'sidebar') {
    return withShell(
      <div className="app app--with-sidebar">
        {navRail}
        <div className="app__screen">{pluginFrame(openView, 'plugin-view')}</div>
      </div>,
      openView.label ?? openView.plugin,
    );
  }

  if (setup || activeScreen === 'settings') {
    const step = setupStep(settingsData?.config.providers ?? [], settingsData?.agents ?? []);
    const setupTab = step.step === 'provider' ? 'providers' : 'agents';
    const panel = (
      <div className={`app ${layout === 'sidebar' ? 'app--settings-centered app__screen' : ''}`}>
        <SettingsPanel
          // Moves on to the agents once there is a provider.
          key={setup ? setupTab : 'settings'}
          setup={setup}
          layout={layout}
          postMessage={postMessage}
          settingsData={settingsData}
          onPickTab={() => setMenuOpen(false)}
          initialTab={setup ? setupTab : settingsTab}
          newProjectDir={newProjectDir}
          editAgentId={settingsAgent}
          modelsResult={modelsResult}
          acpRegistry={acpRegistry}
          acpInstall={acpInstall}
          resetAcpInstall={() => setAcpInstall(null)}
          sttCatalogResult={sttCatalogResult}
          ttsCatalogResult={ttsCatalogResult}
          setModelsResult={setModelsResult}
          refreshingSourceId={refreshingSourceId}
          refreshOutcome={refreshOutcome}
          setRefreshOutcome={setRefreshOutcome}
          mcpAuthOutcome={mcpAuthOutcome}
          setMcpAuthOutcome={setMcpAuthOutcome}
          taskRuns={taskRuns}
          orchestrationPending={orchestrationPending}
          onOrchestrationPendingChange={setOrchestrationPending}
          onClose={() => setActiveScreen('chat')}
        />
      </div>
    );
    if (setup) {
      return (
        <div className="app-shell">
          {settingsData && <SetupBanner step={step} />}
          <div className="app app--with-sidebar">{panel}</div>
        </div>
      );
    }
    return layout === 'sidebar' ? (
      withShell(
        <div className="app app--with-sidebar">
          {navRail}
          {panel}
        </div>,
        t('nav.settings'),
      )
    ) : (
      panel
    );
  }

  const deleted = sessions.find((s) => s.id === pendingDelete?.sessionId);
  const deletedBranch = (deleted?.worktree ?? deleted?.leftWorktree)?.branch;
  const deleteOverlay = pendingDelete && (
    <div className="app__confirm-overlay" onClick={cancelDeleteSession}>
      <div className="app__confirm-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="app__confirm-title">{t('chat.deleteConversation')}</div>
        <p className="app__confirm-message">
          {t('chat.deleteConfirm', { title: pendingDelete.title })}
          {deletedBranch && ` ${t('chat.worktreeGoesToo', { branch: deletedBranch })}.`}
        </p>
        <div className="app__confirm-buttons">
          <button className="app__confirm-btn" onClick={cancelDeleteSession}>{t('common.cancel')}</button>
          <button className="app__confirm-btn app__confirm-btn--danger" onClick={confirmDeleteSession}>{t('common.delete')}</button>
        </div>
      </div>
    </div>
  );

  if (layout === 'sidebar') {
    // A new conversation still lets choose its folder and its agent.
    const started = selectedSessionId !== null || chatState.items.length > 0;
    const openFolder = folderOf(openDir, folders ?? NO_FOLDERS);
    const gitRefresh = `${chatState.items.length} ${chatState.status} ${branchWorks}`;
    const { contextUsage } = chatState;
    const details = (
      <>
        {started && (
          <ChatPlace
            dir={openDir}
            folders={folders ?? NO_FOLDERS}
            folder={openFolder}
            worktree={openSession?.worktree}
            refresh={gitRefresh}
            shown={panelShown}
            preparing={chatState.preparing}
            onStop={onAbort}
          >
            {(head) =>
              openSession && (
                // One dialog, and one request being written, for each conversation.
                <Fragment key={openSession.id}>
                  <WorktreeControls
                    chat={openSession}
                    head={head}
                    busy={chatState.status === 'streaming'}
                    next={wantsWorktree}
                    onNext={
                      coordinates || activeAgent?.external ? undefined : (on) => setWorktreeNext(on ? openSession.id : null)
                    }
                  />
                  <ChatWork chat={openSession} busy={chatState.status === 'streaming'} shown={panelShown} onDone={() => setBranchWorks((n) => n + 1)} />
                </Fragment>
              )
            }
          </ChatPlace>
        )}
        {openSession && !openSession.worktree && (coordinates || openFolder.project) && (
          <ChatMode coordinator={coordinates} onCoordinator={onSetCoordinator} />
        )}
        <ChatDocker agent={activeAgent} folder={openFolder} />
        {contextUsage && <ChatContext usage={contextUsage} actions={contextActions} />}
        <ClosedCanvases canvases={canvases} onOpen={onOpenCanvas} />
        <ChatAgent agent={activeAgent} />
        <PluginSections
          pages={pluginPages}
          options={pluginOptions}
          choices={pluginChoices}
          instructions={pluginInstructions}
          onChoose={(key, value) => {
            setPluginChoices((prev) => ({ ...prev, [key]: value }));
            postMessage({ type: 'setPluginChoice', key, value });
          }}
          frame={(page) => pluginFrame(page, 'plugin-view')}
        />
      </>
    );
    const panelTools: PanelTool[] = [
      {
        id: 'terminal',
        name: t('terminal.name'),
        Icon: ShellIcon,
        why: noTerminals ? serverText(noTerminals.message, noTerminals) : openSession ? undefined : t('terminal.needsChat'),
        open: () => {
          openingTool.current = true;
          postMessage({ type: 'openTerminal' });
        },
      },
    ];
    panelTools.push({
      id: CODE_TAB,
      name: t('code.name'),
      Icon: CodeIcon,
      why: !openSession ? t('terminal.needsChat') : code ? undefined : t('code.needsFolder'),
      open: () => {
        code?.setOpen(true);
        setActiveTool(CODE_TAB);
      },
    });
    const quote = (text: string) => {
      setCodeWide(false);
      setComposerDraft((draft) => (draft ? `${draft.replace(/\n*$/, '')}\n\n${text}` : text));
      setComposerFocusToken((n) => n + 1);
      if (narrow) showPanel(false);
    };
    const toolTabs: ToolTab[] = terminals.map((terminal) => ({
      id: terminal.id,
      name: t('terminal.tab', { n: terminal.n }),
      title: terminal.dir,
      Icon: ShellIcon,
      closeLabel: t('terminal.close'),
      onClose: () => postMessage({ type: 'closeTerminal', id: terminal.id }),
      render: (hidden) => (
        <TerminalTab
          terminal={terminal}
          hidden={hidden}
          postMessage={postMessage}
          onQuote={quote}
        />
      ),
    }));
    if (code?.open) {
      toolTabs.unshift({
        id: CODE_TAB,
        name: code.unsaved.length > 0 ? `${t('code.name')} •` : t('code.name'),
        title: code.dir,
        Icon: CodeIcon,
        closeLabel: t('code.close'),
        // What it may ask is in the tab.
        onClose: () => {
          if (code.unsaved.length > 0) setActiveTool(CODE_TAB);
          code.close();
        },
        render: (hidden) => (
          <CodeTab
            key={code.dir}
            files={code}
            hidden={hidden}
            refresh={gitRefresh}
            wide={codeWide}
            onWide={narrow ? undefined : setCodeWide}
            onQuote={quote}
          />
        ),
      });
    }
    return withShell(
      <div className="app app--with-sidebar">
        {navRail}
        <ChatSidebar
          agents={agents}
          sessions={sessions}
          folders={folders ?? NO_FOLDERS}
          selectedId={selectedSessionId}
          agentFilter={agentFilter}
          collapsed={collapsedGroups}
          pinned={pinnedSessions}
          marks={marks ?? NO_MARKS}
          tasks={openTasks ?? NO_TASKS}
          view={chatView}
          actions={sidebarActions}
        />

        <div className="chat-split" ref={splitRef}>
          <main className="app__chat-pane">
            {selectedAgentId ? (
              <>
                <header className="app__chat-header app__chat-header--row">
                  {menuButton}
                  <div className="app__chat-header-info">
                    <h2 className="app__chat-header-title">{openSession?.title ?? t('chat.newChat')}</h2>
                    <span className="app__chat-header-status">
                      {started && (
                        <>
                          <span className="app__chat-header-place" title={openDir || undefined}>
                            <FolderKindIcon folder={openFolder} size={13} />
                            {openDir ? dirLabel(openDir, folders ?? NO_FOLDERS) : t('chat.noFolder')}
                          </span>
                          <ChatBranch
                            // Not in the folder's own branch, while its worktree is being made.
                            dir={chatState.preparing === null ? openSession?.worktree?.dir ?? openDir : ''}
                            refresh={gitRefresh}
                            worktree={openSession?.worktree}
                          />
                        </>
                      )}
                      <span className={`agent-status-dot agent-status-dot--active ${chatState.status === 'streaming' ? 'agent-status-dot--pulsing' : ''}`} />
                      {chatState.status === 'streaming' ? t('chat.streaming') : t('chat.ready')}
                    </span>
                  </div>
                  <div className="app__chat-header-side">
                    {contextUsage && !panelShown && (
                      <button
                        className="app__chat-header-btn"
                        title={
                          contextUsage.contextWindow
                            ? t('composer.usage', { used: num(contextUsage.lastTokens), window: num(contextUsage.contextWindow) })
                            : t('composer.usageTokens', { used: num(contextUsage.lastTokens) })
                        }
                        onClick={() => {
                          setActiveTool(null);
                          setOnDetails(true);
                          showPanel(true);
                        }}
                      >
                        {meterOf(contextUsage).dead ? <WarningIcon size={14} /> : <MeterBar usage={contextUsage} />}
                        {contextUsage.percent !== null ? `${contextUsage.percent}%` : num(contextUsage.lastTokens)}
                      </button>
                    )}
                    {!panelOpen && (
                      <button className="app__chat-header-btn" title={t('details.show')} aria-label={t('details.show')} onClick={() => showPanel(true)}>
                        <ShowPanelIcon size={16} />
                      </button>
                    )}
                  </div>
                </header>
                <div className="chat-stage">
                  {pluginPages
                    .filter((page) => page.point === 'ui.backdrop')
                    .map((page) => pluginFrame(page, 'chat-stage__backdrop'))}
                  <FileLinksContext.Provider value={fileLinks}>
                  <MessageList
                    items={chatState.items}
                    sessionId={selectedSessionId}
                    isStreaming={chatState.status === 'streaming'}
                    agentName={selectedAgentName}
                    trailing={confirmCards}
                    canvases={canvases}
                    onOpenCanvas={onOpenCanvas}
                    onOpenFile={code ? onOpenFile : undefined}
                    filesDir={filesDir}
                    taskCards={taskCards}
                    drafts={chatState.drafts}
                    activity={activityOf(chatState)}
                    preparing={chatState.preparing}
                    goTo={goTo?.id === selectedSessionId ? goTo : null}
                  />
                  </FileLinksContext.Provider>
                </div>
                {(chatState.errorText || voice.error) && (
                  <div className="app__error"><WarningIcon size={14} /> {chatState.errorText || voice.error}</div>
                )}
                {!started && (
                  <NewChatBar
                    agents={agents}
                    folders={folders ?? NO_FOLDERS}
                    agentId={selectedAgentId}
                    dir={newDir}
                    coordinator={newCoordinator}
                    worktree={newWorktree}
                    onCoordinator={(on) => startNew(newDir, selectedAgentId, { coordinator: on })}
                    onWorktree={(on) => startNew(newDir, selectedAgentId, { worktree: on })}
                    // Whether the other folder has a repository is not known here.
                    onDir={(dir) => startNew(dir, selectedAgentId, { coordinator: newCoordinator })}
                    // Its own folder, when the other agent's was the one proposed.
                    onAgent={(id) => startNew(newDir === ownDir(selectedAgentId) ? ownDir(id) : newDir, id, { coordinator: newCoordinator, worktree: newWorktree && newDir !== ownDir(selectedAgentId) })}
                  />
                )}
                <Composer
                  disabled={composerDisabled}
                  focusToken={composerFocusToken}
                  onSend={onSend}
                  canAbort={chatState.status === 'streaming'}
                  onAbort={onAbort}
                  voice={
                    voice.available
                      ? {
                          phase: voice.phase,
                          mode: voice.mode,
                          canSpeak: voice.canSpeak,
                          hearing: voice.hearing,
                          engine: voice.engine,
                          setMode: voice.setMode,
                          toggle: voice.toggle,
                        }
                      : null
                  }
                  supervisor={
                    activeAgent?.supervisor === undefined
                      ? null
                      : {
                          on: activeAgent.supervisor,
                          set: (on) => onSetSupervisor(activeAgent.id, on),
                          status: supervisorStatus?.agentId === activeAgent.id ? supervisorStatus.status : null,
                          judging: chatState.supervising !== null,
                        }
                  }
                  reasoning={reasoning && { ...reasoning, set: onSetReasoning }}
                  slashEntries={slashEntries}
                  value={composerDraft}
                  onValueChange={setComposerDraft}
                  attachments={composerFiles}
                  onAttachmentsChange={setComposerFiles}
                  queued={chatState.queue}
                  onUnqueue={onUnqueue}
                  wakes={wakes}
                  openFile={openFile && { at: openFile, told: tellOpenFile, set: onTellOpenFile }}
                  onCancelWake={(id) => postMessage({ type: 'cancelWake', id })}
                />
              </>
            ) : (
              <div className="app__empty-state">
                {agents.length === 0 && <p>{t('chat.noAgentsHint')}</p>}
              </div>
            )}
          </main>
          {selectedAgentId && narrow && panelOpen && <div className="chat-split__scrim" onClick={() => showPanel(false)} />}
          {selectedAgentId && (
            <div
              className={`chat-split__side${detailsShown ? ' chat-split__side--details' : ''}${codeWide && code?.open && activeTool === CODE_TAB ? ' chat-split__side--wide' : ''}`}
              hidden={!panelOpen}
              style={{ width: `${canvasWidth}%` }}
            >
              <div
                className="chat-split__grip"
                role="separator"
                aria-orientation="vertical"
                aria-label={t('canvas.resize')}
                aria-valuenow={Math.round(canvasWidth)}
                tabIndex={0}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  const area = splitRef.current?.getBoundingClientRect();
                  if (!area || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  resizeCanvas(((area.right - e.clientX) / area.width) * 100);
                }}
                onPointerUp={() => saveCanvasWidth(canvasWidth)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') saveCanvasWidth(resizeCanvas(canvasWidth + 2));
                  if (e.key === 'ArrowRight') saveCanvasWidth(resizeCanvas(canvasWidth - 2));
                }}
              />
              <CanvasPanel
                tabs={canvasTabs}
                activeId={activeCanvas}
                onActivate={(id) => {
                  setActiveTool(null);
                  setActiveCanvas(id);
                  setOnDetails(false);
                }}
                onClose={(id) => void canvasRequest(id, 'PATCH', { open: false })}
                onAnswer={onAnswerPlan}
                onHide={() => showPanel(false)}
                hidden={!panelOpen}
                details={{ active: detailsShown, onActivate: () => { setActiveTool(null); setOnDetails(true); }, content: details }}
                tools={{ offered: panelTools, tabs: toolTabs, activeId: activeTool, onActivate: setActiveTool }}
              />
            </div>
          )}
        </div>
        {deleteOverlay}
        {code && <CodeAsks files={code} />}
        {busyTerminal && (
          <div className="app__confirm-overlay" onClick={() => setBusyTerminal(null)}>
            <div className="app__confirm-dialog" onClick={(e) => e.stopPropagation()}>
              <div className="app__confirm-title">{t('terminal.busyTitle')}</div>
              <p className="app__confirm-message">
                {busyTerminal.program ? t('terminal.busy', { program: busyTerminal.program }) : t('terminal.busyUnknown')}
              </p>
              <div className="app__confirm-buttons">
                <button className="app__confirm-btn" onClick={() => setBusyTerminal(null)}>{t('common.cancel')}</button>
                <button
                  className="app__confirm-btn app__confirm-btn--danger"
                  onClick={() => {
                    postMessage({ type: 'closeTerminal', id: busyTerminal.id, force: true });
                    setBusyTerminal(null);
                  }}
                >
                  {t('terminal.close')}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>,
      selectedAgentId ? undefined : t('nav.chat'),
    );
  }

  return (
    <div className="app">
      <header className="app__header">
        <div className="app__header-row">
          <div className="app__logo-title-wrapper">
            <img src={logo} alt="Caretaker" className="app__logo" />
            <span>Caretaker</span>
          </div>
          <div className="app__controls">
            <div className="app__agent-select-wrapper">
              <select
                className="app__agent-select"
                value={selectedAgentId ?? ''}
                onChange={(e) => {
                  setActivation(null);
                  onSelectAgent(e.target.value);
                }}
              >
                <option value="" disabled>{t('chat.selectAgentOption')}</option>
                {agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                  </option>
                ))}
              </select>
            </div>
            {/* Projects (autonomous tasks) is scheduler-driven, so it's exposed only
                in the sidebar layout (web/desktop), never in the compact/VSCode surface
                — same gating as the Scheduler settings tab. */}
            <button
              className="app__sessions-btn"
              onClick={onToggleSessions}
              disabled={!selectedAgentId}
              title={t('chat.viewConversations')}
            >
              <ChatIcon size={13} /> {sessions.length}
            </button>
            <button
              className="app__new-chat-btn"
              onClick={onCreateSession}
              disabled={!selectedAgentId}
              title={t('chat.newChat')}
            >
              {t('chat.new')}
            </button>
            <button
              className="app__settings-btn"
              onClick={() => {
                setActiveScreen('settings');
                postMessage({ type: 'getSettingsData' });
              }}
              title={t('chat.openSettings')}
            >
              <SettingsIcon className="app__settings-icon" size={14} />
            </button>
          </div>
        </div>
      </header>

      {showSessions && sessions.length > 0 && (
        <div className="app__sessions-dropdown">
          <div className="app__sessions-title">{t('chat.conversationsFor', { agent: selectedAgentName })}</div>
          <div className="app__sessions-list">
            {sessions.map((session) => (
              <div
                key={session.id}
                className={`app__session-item ${selectedSessionId === session.id ? 'app__session-item--active' : ''}`}
                onClick={() => onSelectSession(session.id)}
              >
                <span className="app__session-item-title">{session.title}</span>
                <button
                  className="app__session-item-delete"
                  title={t('chat.deleteConversation')}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteSession(session.id, session.title);
                  }}
                >
                  <DeleteIcon size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {showSessions && sessions.length === 0 && selectedAgentId && (
        <div className="app__sessions-dropdown app__sessions-dropdown--empty">
          <div className="app__sessions-title">{t('chat.noConversations')}</div>
          <p className="app__sessions-empty">{t('chat.noConversationsHint')}</p>
        </div>
      )}

      {!selectedAgentId && (
        <div className="app__empty-state">
          <p>{t('chat.selectAgent')}</p>
        </div>
      )}

      <MessageList
        items={chatState.items}
        sessionId={selectedSessionId}
        isStreaming={chatState.status === 'streaming'}
        agentName={selectedAgentName}
        trailing={confirmCards}
      />
      {(chatState.errorText || voice.error) && (
        <div className="app__error"><WarningIcon size={14} /> {chatState.errorText || voice.error}</div>
      )}
      <Composer
        disabled={composerDisabled}
        focusToken={composerFocusToken}
        onSend={onSend}
        canAbort={chatState.status === 'streaming'}
        onAbort={onAbort}
        contextUsage={chatState.contextUsage}
        contextActions={contextActions}
        voice={
          voice.available
            ? {
                phase: voice.phase,
                mode: voice.mode,
                canSpeak: voice.canSpeak,
                hearing: voice.hearing,
                engine: voice.engine,
                setMode: voice.setMode,
                toggle: voice.toggle,
              }
            : null
        }
        reasoning={reasoning && { ...reasoning, set: onSetReasoning }}
        slashEntries={slashEntries}
        value={composerDraft}
        onValueChange={setComposerDraft}
        attachments={composerFiles}
        onAttachmentsChange={setComposerFiles}
        queued={chatState.queue}
        onUnqueue={onUnqueue}
      />

      {deleteOverlay}
    </div>
  );
}
