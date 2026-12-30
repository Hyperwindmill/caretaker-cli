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
import { CanvasScreen } from './CanvasScreen.js';
import { canvasToShow, clampWidth, writesCanvas } from './canvas_state.js';
import { Fragment, useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { localSelectionFor, onAgentSelected, onSelectFailed, resolvePending, type Activation } from './assistant_activation.js';

import type { 
  AgentSummary,
  CanvasSummary, 
  ChatMessage, 
  ConfirmDecision, 
  HostToView, 
  SupervisorStatus,
  SessionSummary, 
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
import { PluginMenus } from './PluginMenus.js';
import { deliverToolCall, sessionStateOf, type SelectOption } from './plugin_frames.js';
import { Composer, type ComposerAttachment } from './Composer.js';
import { ConfirmCard } from './ConfirmCard.js';
import { SettingsPanel, type TabId } from './SettingsPanel.js';
import { ProjectsTab } from './ProjectsTab.js';
import { useVoice } from './useVoice.js';
import { CanvasIcon, ChatIcon, SettingsIcon, ChevronDownIcon, ChevronRightIcon, ChevronUpIcon, ProjectsIcon, WarningIcon, DeleteIcon, PinIcon, UnpinIcon, PluginIcon } from './icons.js';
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
import { chatReducer, initialChatState, localAttachments, type QueuedMessage, type ChatItem, type PendingConfirm, type State } from './chat_state.js';
import { SetupBanner } from './SetupBanner.js';
import { setupStep } from './setup_step.js';
import { groupSessions } from './session_groups.js';
import { useTranslation } from 'react-i18next';
import { setLanguage } from './i18n/index.js';
import { loadThinkingFromBrowser, loadThinkingFromServer } from './thinking_default.js';

interface AppState {
  agents: AgentSummary[];
  sessions: SessionSummary[];
  selectedAgentId: string | null;
  selectedSessionId: string | null;
  chatState: State;
}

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

export function App({ postMessage, layout = 'compact', setup = false }: AppProps) {
  const { t } = useTranslation();
  const [chatState, dispatch] = useReducer(chatReducer, initialChatState);

  const [agents, setAgents] = useState<AgentSummary[]>([]);
  const [supervisorStatus, setSupervisorStatus] = useState<{ agentId: string; status: SupervisorStatus | null } | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [showSessions, setShowSessions] = useState(false);
  // Closed date groups of the sidebar's conversations, kept in ui-state.json.
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([]);
  // Pinned conversations, `<agentId>/<sessionId>`, same file.
  const [pinnedSessions, setPinnedSessions] = useState<string[]>([]);
  const [showAllAgents, setShowAllAgents] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{ sessionId: string; title: string } | null>(null);

  const [activeScreen, setActiveScreen] = useState<'chat' | 'settings' | 'projects' | 'canvas' | `plugin:${string}`>('chat');
  const [settingsTab, setSettingsTab] = useState<TabId | undefined>();
  const [orchestrationPending, setOrchestrationPending] = useState(0);
  const [settingsData, setSettingsData] = useState<{
    config: CaretakerConfig;
    agents: AgentConfig[];
    pluginsFile: PluginsFile;
    mcpServersFile: { servers: McpServerConfig[] };
    availableTools: string[];
  } | null>(null);
  useEffect(() => {
    if (settingsData) setLanguage(settingsData.config.language);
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
  const [canvasHidden, setCanvasHidden] = useState(false);
  const [canvasWidth, setCanvasWidth] = useState(55);
  const [writingCanvas, setWritingCanvas] = useState(false);
  const splitRef = useRef<HTMLDivElement>(null);
  // What the `/` menu offers, with the agent it belongs to.
  const [slash, setSlash] = useState<{ agentId: string; entries: SlashEntry[] } | null>(null);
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

      switch (msg.type) {
        case 'ready':
          return;
        case 'agentsLoaded':
          setAgents(msg.agents);
          // Don't auto-select - let user choose
          return;
        case 'sessionsLoaded':
          setSessions(msg.sessions);
          return;
        case 'sessionLoaded':
          dispatch({ kind: 'load-history', messages: msg.messages });
          return;
        case 'chunk':
          dispatch({ kind: 'append-chunk', text: msg.text });
          return;
        case 'thinking':
          dispatch({ kind: 'append-thinking', text: msg.text });
          return;
        case 'tool_draft':
          setWritingCanvas(writesCanvas(msg.name));
          return;
        case 'canvasesLoaded':
          setCanvases(msg.canvases);
          if (msg.show) {
            setActiveCanvas(msg.show);
            setCanvasHidden(false);
          }
          return;
        case 'tool_call':
          setWritingCanvas(false);
          dispatch({ kind: 'tool-call', id: msg.id, name: msg.name, args: msg.args });
          return;
        case 'tool_result':
          dispatch({ kind: 'tool-result', id: msg.id, content: msg.content });
          return;
        case 'permission_request':
          dispatch({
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
          dispatch({ kind: 'supervising', tool: msg.tool });
          return;
        case 'supervised':
          dispatch({ kind: 'supervised', id: msg.id, approval: msg.approval });
          return;
        case 'done':
          setWritingCanvas(false);
          dispatch({ kind: 'done' });
          return;
        case 'error':
          setWritingCanvas(false);
          dispatch({ kind: 'error', text: serverText(msg.message, msg) });
          // A refused agent switch (e.g. missing provider) never gets its
          // `agentSelected`; drop a waiting assistant activation.
          setActivation(onSelectFailed);
          return;
        case 'queueSent':
          dispatch({ kind: 'queue-sent', ids: msg.ids });
          return;
        case 'queueReturned':
          dispatch({ kind: 'queue-returned', ids: msg.ids });
          return;
        case 'queueRemoved':
          dispatch({ kind: 'queue-removed', id: msg.id });
          return;
        case 'contextUsage':
          dispatch({ kind: 'context-usage', usage: msg.usage });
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


  const onSend = (
    text: string,
    attachments?: Array<{ name: string; mime: string; base64: string }>,
    voice?: boolean,
  ): void => {
    const trimmed = text.trim();
    if (!trimmed && (!attachments || attachments.length === 0)) return;


    const msg: Extract<ViewToHost, { type: 'start' }> = { type: 'start', prompt: trimmed, attachments };
    if (chatState.status === 'streaming') {
      msg.queueId = newQueueId();
      dispatch({ kind: 'queue-add', message: { id: msg.queueId, text: trimmed, attachments } });
    } else {
      dispatch({ kind: 'send-user', text: trimmed, attachments: localAttachments(attachments) });
    }
    if (voice) msg.voice = true;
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

  // Another conversation: its own canvases arrive, on screen if any is open.
  const showCanvasesAgain = (): void => {
    setCanvases([]);
    setCanvasHidden(false);
    setWritingCanvas(false);
  };

  // Stable, as MessageList needs. The new list comes from the server.
  const onOpenCanvas = useCallback((id: string): void => {
    setActiveCanvas(id);
    setCanvasHidden(false);
    void canvasRequest(id, 'PATCH', { open: true });
  }, []);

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

  const onSelectAgent = (agentId: string): void => {
    if (!agentId) return; // Ignore empty selection
    setSelectedAgentId(agentId);
    setSelectedSessionId(null);
    setShowSessions(false);
    setShowAllAgents(false);
    postMessage({ type: 'selectAgent', agentId });
    showCanvasesAgain();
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
      .then(({ collapsedSessionGroups, pinnedSessions, thinkingOpen, canvasWidth: savedWidth }: Record<string, unknown>) => {
        loadThinkingFromServer(thinkingOpen);
        if (Array.isArray(collapsedSessionGroups)) setCollapsedGroups(collapsedSessionGroups);
        if (typeof savedWidth === 'number') setCanvasWidth(savedWidth);
        if (Array.isArray(pinnedSessions)) setPinnedSessions(pinnedSessions);
      })
      .catch(() => {});
  }, [layout]);

  const onToggleSessionGroup = (id: string): void => {
    const next = collapsedGroups.includes(id) ? collapsedGroups.filter((g) => g !== id) : [...collapsedGroups, id];
    setCollapsedGroups(next);
    void fetch('/api/ui-state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ collapsedSessionGroups: next }),
    }).catch(() => {});
  };

  const isPinned = (sessionId: string): boolean => pinnedSessions.includes(`${selectedAgentId}/${sessionId}`);

  const onTogglePin = (sessionId: string): void => {
    const key = `${selectedAgentId}/${sessionId}`;
    const pinned = !pinnedSessions.includes(key);
    setPinnedSessions(pinned ? [...pinnedSessions, key] : pinnedSessions.filter((k) => k !== key));
    void fetch('/api/ui-state/pin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: selectedAgentId, sessionId, pinned }),
    }).catch(() => {});
  };

  const onSelectSession = (sessionId: string): void => {
    setSelectedSessionId(sessionId);
    setShowSessions(false);
    postMessage({ type: 'selectSession', sessionId });
    showCanvasesAgain();
    // Clear chat state when switching session
    dispatch({ kind: 'clear' });
  };

  const onCreateSession = (): void => {
    setSelectedSessionId(null);
    setShowSessions(false);
    postMessage({ type: 'createSession' });
    showCanvasesAgain();
    // Clear chat state when creating new session
    dispatch({ kind: 'clear' });
  };

  const onDeleteSession = (sessionId: string, title: string): void => {
    // VSCode webviews disable window.confirm(); use an inline confirmation
    // card instead so the feature works in both the web app and the sidebar.
    setPendingDelete({ sessionId, title });
  };

  const confirmDeleteSession = (): void => {
    if (!pendingDelete) return;
    const { sessionId } = pendingDelete;
    if (selectedSessionId === sessionId) {
      setSelectedSessionId(null);
      dispatch({ kind: 'clear' });
    }
    postMessage({ type: 'deleteSession', sessionId });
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
      setShowAllAgents(false);
    }
    onCreateSession();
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
  const pluginFrame = (page: PluginPage, className: string) => (
    <PluginFrame
      key={`${page.key} ${page.src}`}
      page={page}
      className={className}
      sessionState={sessionStateOf(chatState)}
      options={pluginOptions}
      choices={pluginChoices}
      filesVersion={pluginFiles}
      onOptions={onPluginOptions}
      onInstructions={onPluginInstructions}
      onFilesChanged={onPluginFilesChanged}
    />
  );
  const pluginViews = pluginPages.filter((page) => page.point === 'ui.view');

  // While the agent works, messages are queued (see onSend).
  const composerDisabled = !selectedAgentId;

  const slashEntries = slash && slash.agentId === selectedAgentId ? slash.entries : undefined;
  const selectedAgentName = agents.find((a) => a.id === selectedAgentId)?.name;
  const activeAgent = agents.find((a) => a.id === selectedAgentId);

  const openScreen = (screen: typeof activeScreen, tab?: TabId) => {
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
  const withShell = (content: ReactNode) => (
    <div className="app-shell">
      <UpdateBanner status={updateStatus} setStatus={setUpdateStatus} />
      {content}
    </div>
  );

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
  const navRail = (
    <nav className="app__nav">
      <img src={logo} alt="Caretaker" className="app__logo app__nav-logo" />
      {navItems.map(({ id, label, Icon }) => (
        <button
          key={id}
          className={`app__nav-btn ${activeScreen === id ? 'app__nav-btn--active' : ''}`}
          onClick={() => openScreen(id)}
          title={label}
        >
          <Icon size={18} />
          <span>{label}</span>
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
          <ProjectsTab agents={agents} onOpenSettings={() => openScreen('settings', 'projects')} postMessage={postMessage} />
        </div>
      </div>,
    );
  }

  if (activeScreen === 'canvas' && layout === 'sidebar') {
    return withShell(
      <div className="app app--with-sidebar">
        {navRail}
        <div className="app__screen"><CanvasScreen /></div>
      </div>,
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
          initialTab={setup ? setupTab : settingsTab}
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
      )
    ) : (
      panel
    );
  }

  const deleteOverlay = pendingDelete && (
    <div className="app__confirm-overlay" onClick={cancelDeleteSession}>
      <div className="app__confirm-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="app__confirm-title">{t('chat.deleteConversation')}</div>
        <p className="app__confirm-message">
          {t('chat.deleteConfirm', { title: pendingDelete.title })}
        </p>
        <div className="app__confirm-buttons">
          <button className="app__confirm-btn" onClick={cancelDeleteSession}>{t('common.cancel')}</button>
          <button className="app__confirm-btn app__confirm-btn--danger" onClick={confirmDeleteSession}>{t('common.delete')}</button>
        </div>
      </div>
    </div>
  );

  if (layout === 'sidebar') {
    const canvasTabs = canvases.filter((c) => c.open);
    const canvasShown = canvasTabs.length > 0 && !canvasHidden;
    const toggleCanvas = () => {
      const target = canvasToShow(canvases);
      if (canvasShown) setCanvasHidden(true);
      else if (canvasTabs.length > 0) setCanvasHidden(false);
      else if (target) onOpenCanvas(target.id);
    };
    return withShell(
      <div className="app app--with-sidebar">
        {navRail}
        <aside className="app__sidebar">
          <div className="app__sidebar-content">
            <div className="app__sidebar-section">
              <div className="app__sidebar-section-title">{t('chat.agents')}</div>
              <div className="app__sidebar-agents-list">
                {selectedAgentId && !showAllAgents ? (
                  <button
                    className="app__sidebar-agent-item app__sidebar-agent-item--collapsed-active"
                    onClick={() => setShowAllAgents(true)}
                    title={t('chat.switchAgent')}
                  >
                    <span className="agent-status-dot agent-status-dot--active" />
                    <span className="app__sidebar-agent-name">{activeAgent?.name || selectedAgentId}</span>
                    <ChevronDownIcon className="app__sidebar-chevron" size={10} />
                  </button>
                ) : (
                  <div className={`app__sidebar-agents-list-expanded ${selectedAgentId ? 'app__sidebar-agents-list-expanded--has-active' : ''}`}>
                    {agents.length === 0 ? (
                      <div className="app__sidebar-empty-text">{t('chat.noAgents')}</div>
                    ) : (
                      agents.map((agent) => {
                        const isSelected = selectedAgentId === agent.id;
                        return (
                          <button
                            key={agent.id}
                            className={`app__sidebar-agent-item ${isSelected ? 'app__sidebar-agent-item--active' : ''}`}
                            onClick={() => {
                              if (isSelected) {
                                setShowAllAgents(false);
                              } else {
                                setActivation(null);
                                onSelectAgent(agent.id);
                              }
                            }}
                          >
                            <span className={`agent-status-dot ${isSelected ? 'agent-status-dot--active' : ''}`} />
                            <span className="app__sidebar-agent-name">{agent.name}</span>
                            {isSelected && (
                              <ChevronUpIcon className="app__sidebar-chevron app__sidebar-chevron--up" size={10} />
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            </div>

            {selectedAgentId && (
              <div className="app__sidebar-section">
                <div className="app__sidebar-section-header">
                  <span className="app__sidebar-section-title">{t('chat.conversations')}</span>
                  <button
                    className="app__sidebar-new-chat-btn"
                    onClick={onCreateSession}
                    title={t('chat.newChat')}
                  >
                    {t('chat.new')}
                  </button>
                </div>
                <div className="app__sidebar-sessions-list">
                  {sessions.length === 0 ? (
                    <div className="app__sidebar-empty-text">{t('chat.noConversations')}</div>
                  ) : (
                    groupSessions(sessions, isPinned, new Date()).map((group) => {
                      const collapsed = collapsedGroups.includes(group.id);
                      return (
                        <Fragment key={group.id}>
                          <button
                            className="app__sidebar-session-group"
                            aria-expanded={!collapsed}
                            onClick={() => onToggleSessionGroup(group.id)}
                          >
                            {collapsed ? <ChevronRightIcon size={12} /> : <ChevronDownIcon size={12} />}
                            <span>{t(`sessionGroups.${group.id}`)}</span>
                            {collapsed && <span className="app__sidebar-session-group-count">{group.sessions.length}</span>}
                          </button>
                          {!collapsed && group.sessions.map((session) => (
                            <div
                              key={session.id}
                              className={`app__sidebar-session-item ${selectedSessionId === session.id ? 'app__sidebar-session-item--active' : ''}`}
                              onClick={() => onSelectSession(session.id)}
                            >
                              <span className="app__sidebar-session-icon"><ChatIcon size={13} /></span>
                              <span className="app__sidebar-session-title" title={session.title}>{session.title}</span>
                              <button
                                className="app__sidebar-session-pin"
                                title={isPinned(session.id) ? t('chat.unpin') : t('chat.pin')}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onTogglePin(session.id);
                                }}
                              >
                                {isPinned(session.id) ? <UnpinIcon size={12} /> : <PinIcon size={12} />}
                              </button>
                              <button
                                className="app__sidebar-session-delete"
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
                        </Fragment>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        </aside>

        <div className="chat-split" ref={splitRef}>
          <main className="app__chat-pane">
            {selectedAgentId ? (
              <>
                <header className="app__chat-header app__chat-header--row">
                  <div className="app__chat-header-info">
                    <h2 className="app__chat-header-title">{selectedAgentName}</h2>
                    <span className="app__chat-header-status">
                      <span className={`agent-status-dot agent-status-dot--active ${chatState.status === 'streaming' ? 'agent-status-dot--pulsing' : ''}`} />
                      {chatState.status === 'streaming' ? t('chat.streaming') : t('chat.ready')}
                    </span>
                  </div>
                  {canvases.length > 0 && (
                    <button
                      className="app__canvas-toggle"
                      aria-pressed={canvasShown}
                      title={canvasShown ? t('canvas.hide') : t('canvas.show')}
                      onClick={toggleCanvas}
                    >
                      <CanvasIcon size={15} /> {t('canvas.count', { count: canvases.length })}
                    </button>
                  )}
                </header>
                <div className="chat-stage">
                  {pluginPages
                    .filter((page) => page.point === 'ui.backdrop')
                    .map((page) => pluginFrame(page, 'chat-stage__backdrop'))}
                  <MessageList
                    items={chatState.items}
                    sessionId={selectedSessionId}
                    isStreaming={chatState.status === 'streaming'}
                    agentName={selectedAgentName}
                    trailing={confirmCards}
                    canvases={canvases}
                    onOpenCanvas={onOpenCanvas}
                    activity={writingCanvas ? 'canvas' : chatState.supervising ? 'supervisor' : undefined}
                  />
                </div>
                {(chatState.errorText || voice.error) && (
                  <div className="app__error"><WarningIcon size={14} /> {chatState.errorText || voice.error}</div>
                )}
                <PluginMenus
                  pages={pluginPages}
                  options={pluginOptions}
                  choices={pluginChoices}
                  instructions={pluginInstructions}
                  onChoose={(key, value) => {
                    setPluginChoices((prev) => ({ ...prev, [key]: value }));
                    postMessage({ type: 'setPluginChoice', key, value });
                  }}
                />
                <Composer
                  disabled={composerDisabled}
                  focusToken={composerFocusToken}
                  onSend={onSend}
                  canAbort={chatState.status === 'streaming'}
                  onAbort={onAbort}
                  contextUsage={chatState.contextUsage}
                  voice={
                    voice.available
                      ? {
                          phase: voice.phase,
                          mode: voice.mode,
                          canSpeak: voiceConfig?.canSpeak ?? false,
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
                  slashEntries={slashEntries}
                  value={composerDraft}
                  onValueChange={setComposerDraft}
                  attachments={composerFiles}
                  onAttachmentsChange={setComposerFiles}
                  queued={chatState.queue}
                  onUnqueue={onUnqueue}
                />
              </>
            ) : (
              <div className="app__empty-state">
                <p>{t('chat.selectAgentSidebar')}</p>
              </div>
            )}
          </main>
          {canvasShown && (
            <div className="chat-split__side" style={{ width: `${canvasWidth}%` }}>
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
                onActivate={setActiveCanvas}
                onClose={(id) => void canvasRequest(id, 'PATCH', { open: false })}
                onHide={() => setCanvasHidden(true)}
              />
            </div>
          )}
        </div>
        {deleteOverlay}
      </div>,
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
        voice={
          voice.available
            ? {
                phase: voice.phase,
                mode: voice.mode,
                canSpeak: voiceConfig?.canSpeak ?? false,
                setMode: voice.setMode,
                toggle: voice.toggle,
              }
            : null
        }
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
