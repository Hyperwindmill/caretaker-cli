// Sidebar webview provider. Holds at most one ChatSessionController
// per webview view; lazy-instantiates it on the first user `start`
// after running the preconditions (workspace folder open, agent
// configured, provider known, tools resolvable).
//
// Preconditions failures become `error` events shown inline in the
// webview. No special state events yet — keep the bridge thin.

import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import { watch, existsSync, mkdirSync } from 'node:fs';
import type { FSWatcher } from 'node:fs';

import * as harness from '@hyperwindmill/caretaker-cli/harness';
import {
  loadAgents,
  loadConfig,
  dataDir,
  agentsPath,
  saveAgents,
  saveConfig,
  loadPlugins,
  savePlugins,
  loadMcpServers,
  saveMcpServers,
  validateRepositoryUrl,
  validateProjectIds,
  codedMessage,
  pageInLanguage,
} from '@hyperwindmill/caretaker-cli/store';
import {
  createSource,
  deleteSource,
  patchSource,
  refreshSource,
  listSources,
  listPlugins,
} from '@hyperwindmill/caretaker-cli/plugins';
import {
  createMcpServer,
  deleteMcpServer,
  patchMcpServer,
  listMcpServers,
  listMcpServerTools,
  authenticateMcpServer,
  revokeMcpAuth,
  readOAuthBlob,
} from '@hyperwindmill/caretaker-cli/mcp';
import {
  fetchAcpRegistry,
  installAcpAgent,
} from '@hyperwindmill/caretaker-cli/acp';

import {
  listForAgent,
  readSession,
  deleteSession,
  updateSessionReasoning,
  computeContextUsage,
} from '@hyperwindmill/caretaker-cli/session';
import type {
  AgentConfig,
  ProviderConfig,
  PluginsFile,
  McpServerConfig,
} from '@hyperwindmill/caretaker-cli/types';

import {
  parseViewToHost,
  type ConfirmDecision,
  type HostToView,
  type ViewToHost,
} from 'webview-ui/bridge';
import { ChatSessionController, metered, type ChatCallbacks, type MeteredUsage } from './session.js';

export class SidebarWebviewProvider implements vscode.WebviewViewProvider {
  public static readonly viewId = 'caretaker.chatView';

  private view: vscode.WebviewView | null = null;
  private controller: ChatSessionController | null = null;
  /** Set when the agent or its provider changed on disk: the controller holds
   *  the config it was built with, so the next turn rebuilds it (history is
   *  reloaded from disk via currentSessionId). A running turn is never cut. */
  private controllerStale = false;
  private currentAgent: AgentConfig | null = null;
  private currentProvider: ProviderConfig | null = null;
  private currentTools: harness.Tool[] | null = null;
  private currentSessionId: string | null = null;
  /** The reasoning level chosen for the next new conversation. */
  private newReasoning: string | undefined;
  private reasoningAsked = 0;
  private agents: AgentConfig[] = [];
  private watcher: FSWatcher | null = null;
  /** Pending confirm-gate round-trips: tool-call id → resolver for the
   * decision Promise the controller is awaiting. Cleared when the
   * matching `permission_response` arrives or when the run aborts (in
   * which case every pending entry resolves with `'reject'` so the
   * harness loop unblocks). */
  private pendingConfirms = new Map<string, (d: ConfirmDecision) => void>();

  constructor(private readonly extensionUri: vscode.Uri) {}

  resolveWebviewView(
    view: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken,
  ): void {
    this.view = view;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist')],
    };

    const stopAcpCommands = harness.onAcpCommands((agentId) => {
      if (agentId === this.currentAgent?.id) void this.sendSlashEntries(view.webview);
    });

    const stopReasoning = harness.onReasoningChange((agentId) => {
      if (agentId === this.currentAgent?.id) void this.sendReasoning(view.webview);
    });

    view.onDidDispose(() => {
      stopAcpCommands();
      stopReasoning();
      this.resolveAllPending('reject');
      this.controller?.abort();
      this.controller = null;
      if (this.watcher) {
        this.watcher.close();
        this.watcher = null;
      }
      this.view = null;
    });

    view.webview.onDidReceiveMessage((raw) => {
      const msg = parseViewToHost(raw);
      if (!msg) {
        console.warn('[caretaker] dropped malformed message from webview', raw);
        return;
      }
      void this.handleMessage(view.webview, msg);
    });

    // Last, once everything listens: the page needs the language before its first render.
    void loadConfig()
      .then((config) => config.language, () => undefined)
      .then((language) => {
        if (this.view === view) view.webview.html = pageInLanguage(this.renderHtml(view.webview), language);
      });
  }

  private async initializeView(webview: vscode.Webview): Promise<void> {
    this.post(webview, { type: 'ready' });
    await this.loadAgentsAndSend(webview);
    this.setupWatcher(webview);
  }

  private setupWatcher(webview: vscode.Webview): void {
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }

    try {
      const dir = dataDir();
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
      }

      this.watcher = watch(dir, (eventType, filename) => {
        if (
          filename === 'agents.json' ||
          filename === 'caretaker.json' ||
          filename === 'plugins.json' ||
          filename === 'mcp.json'
        ) {
          void this.loadAgentsAndSend(webview);
          void this.sendSettingsData(webview);
        }
      });
    } catch (err) {
      console.warn('[caretaker] failed to set up file watchers:', err);
    }
  }

  private async sendSettingsData(webview: vscode.Webview): Promise<void> {
    try {
      const [config, agents, pluginsFile, mcpServersFile] = await Promise.all([
        loadConfig(),
        loadAgents(),
        loadPlugins(),
        loadMcpServers(),
      ]);
      const availableTools = harness.pickerToolNames(harness.tools.list());
      const enrichedServers = mcpServersFile.servers.map((server) => {
        let hasMcpTokens = false;
        try {
          hasMcpTokens = readOAuthBlob(server).tokens != null;
        } catch {
          // Decrypt failures treated as no tokens to prevent settings page crash
        }
        return { ...server, hasMcpTokens };
      });
      this.post(webview, {
        type: 'settingsDataLoaded',
        config,
        agents,
        pluginsFile,
        mcpServersFile: { servers: enrichedServers },
        availableTools,
      });
    } catch (err) {
      console.warn('[caretaker] failed to load settings data:', err);
    }
  }

  private async sendSlashEntries(webview: vscode.Webview): Promise<void> {
    if (!this.currentAgent || !this.currentProvider) return;
    const agentId = this.currentAgent.id;
    const entries = await harness.listSlashEntries(this.currentAgent, this.currentProvider);
    this.post(webview, { type: 'slashEntriesLoaded', agentId, entries });
  }

  /** The levels of the open conversation's model, and the one chosen. */
  private async sendReasoning(webview: vscode.Webview): Promise<void> {
    const asked = ++this.reasoningAsked;
    const [agent, provider, sessionId] = [this.currentAgent, this.currentProvider, this.currentSessionId];
    if (!agent || !provider) return;
    // A provider may take seconds: the levels of another model must not stay.
    const slow = setTimeout(() => {
      if (asked === this.reasoningAsked) this.post(webview, { type: 'reasoning', levels: [], current: '', chosen: '' });
    }, 200);
    const menu = await harness.reasoningMenu(agent, provider, sessionId ?? undefined).catch(() => null);
    clearTimeout(slow);
    const session = sessionId && (await readSession(agent.id, sessionId).catch(() => null));
    if (asked !== this.reasoningAsked) return;
    const chosen = (session ? session.meta.reasoning : this.newReasoning) ?? agent.reasoning ?? '';
    this.post(webview, { type: 'reasoning', levels: menu?.levels ?? [], current: menu?.current ?? '', chosen });
  }

  /** Another conversation is on screen, or a new one: `sessionId` null. */
  private openConversation(webview: vscode.Webview, sessionId: string | null): void {
    this.currentSessionId = sessionId;
    this.controller = null;
    this.newReasoning = undefined;
    void this.sendReasoning(webview);
  }

  private async loadAgentsAndSend(webview: vscode.Webview): Promise<void> {
    try {
      const [agentsRes, configRes] = await Promise.all([loadAgents(), loadConfig()]);
      this.agents = agentsRes;
      const providers = configRes.providers;

      const agentSummaries = this.agents.map((a) => ({
        id: a.id,
        name: a.name,
        model: a.model,
        provider: a.provider,
      }));
      this.post(webview, { type: 'agentsLoaded', agents: agentSummaries });
      this.post(webview, { type: 'voiceConfig', voice: null });


      // Select default agent if none is active
      if (!this.currentAgent && this.agents.length > 0) {
        const requestedName = vscode.workspace
          .getConfiguration('caretaker')
          .get<string>('defaultAgent')
          ?.trim();
        const defaultAgent = requestedName
          ? this.agents.find((a) => a.name === requestedName)
          : this.agents[0];
        if (defaultAgent) {
          await this.selectAgentInternal(webview, defaultAgent, providers);
          return;
        }
      }

      // If currentAgent is set, check if it was modified on disk and refresh in-place
      if (this.currentAgent) {
        const freshAgent = this.agents.find((a) => a.id === this.currentAgent!.id);
        if (freshAgent) {
          const r = harness.refreshAgentRuntime(
            { agent: this.currentAgent, provider: this.currentProvider },
            freshAgent,
            providers,
          );
          if (!r.ok) {
            this.post(webview, { type: 'error', message: r.error });
            return;
          }
          this.currentAgent = r.agent;
          this.currentProvider = r.provider;
          void this.sendReasoning(webview);
          await this.sendSlashEntries(webview);
          if (r.changed) this.controllerStale = true;
          if (r.toolsChanged) {
            this.currentTools = await harness.resolveAgentTools(this.currentAgent, harness.tools);
            this.postContextUsage(webview, this.controller?.getContextUsage());
          }
        }
      }
    } catch (err) {
      this.post(webview, {
        type: 'error',
        ...codedMessage('error.loadConfig', undefined, ` ${err instanceof Error ? err.message : String(err)}`),
      });
    }
  }

  private async selectAgentInternal(
    webview: vscode.Webview,
    agent: AgentConfig,
    providers: ProviderConfig[],
  ): Promise<void> {
    const provider = providers.find((p) => p.name === agent.provider);
    if (!provider) {
      this.post(webview, {
        type: 'error',
        ...codedMessage('error.providerMissing', { provider: agent.provider, agent: agent.name }),
      });
      return;
    }

    this.currentAgent = agent;
    this.currentProvider = provider;
    await this.sendSlashEntries(webview);
    this.currentTools = await harness.resolveAgentTools(agent, harness.tools);
    this.openConversation(webview, null);
    this.post(webview, { type: 'contextUsage', usage: null });

    // Load sessions for this agent
    await this.loadSessionsAndSend(webview, agent.id);
  }

  private async loadSessionsAndSend(webview: vscode.Webview, agentId: string): Promise<void> {
    try {
      const entries = await listForAgent(agentId);
      const sessionSummaries = entries.map((e) => ({
        id: e.meta.id,
        title: e.meta.title,
        updatedAt: e.updatedAt.toISOString(),
      }));
      this.post(webview, { type: 'sessionsLoaded', sessions: sessionSummaries });
    } catch (err) {
      console.warn('[caretaker] failed to load sessions:', err);
      this.post(webview, { type: 'sessionsLoaded', sessions: [] });
    }
  }

  private async loadSessionMessagesAndSend(
    webview: vscode.Webview,
    agentId: string,
    sessionId: string,
  ): Promise<void> {
    try {
      const session = await readSession(agentId, sessionId);
      const messages = session.messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        parts: m.parts,
        toolCallId: m.toolCallId,
        ...(m.model ? { model: m.model } : {}),
        ...(m.compaction ? { compaction: m.compaction } : {}),
        createdAt: m.createdAt,
      }));
      this.post(webview, { type: 'sessionLoaded', messages });

      this.postContextUsage(
        webview,
        computeContextUsage(session.messages, this.currentAgent?.model ?? null, this.currentProvider).then((usage) =>
          this.currentAgent ? metered(usage, this.currentAgent, this.currentProvider) : usage,
        ),
        sessionId,
      );
    } catch (err) {
      console.warn('[caretaker] failed to load session messages:', err);
      this.post(webview, { type: 'error', ...codedMessage('error.loadHistory') });
    }
  }

  private async handleMessage(webview: vscode.Webview, msg: ViewToHost): Promise<void> {
    switch (msg.type) {
      case 'webviewReady':
        void this.initializeView(webview);
        return;
      case 'start':
        await this.handleStart(webview, msg.prompt, msg.attachments, msg.queueId);
        return;
      case 'compact': {
        const chat = this.currentSessionId ? this.readyController(webview) : null;
        await chat?.compact(msg.focus, this.callbacks(webview));
        return;
      }
      case 'abort':
        this.resolveAllPending('reject');
        this.post(webview, { type: 'queueReturned', ids: this.controller?.abort() ?? [] });
        return;
      case 'unqueue':
        if (this.controller?.unqueue(msg.id)) this.post(webview, { type: 'queueRemoved', id: msg.id });
        return;
      case 'permission_response': {
        const resolve = this.pendingConfirms.get(msg.id);
        if (resolve) {
          this.pendingConfirms.delete(msg.id);
          resolve(msg.decision);
        }
        return;
      }
      case 'selectAgent': {
        const agent = this.agents.find((a) => a.id === msg.agentId);
        if (!agent || !this.view) return;
        const providers = (await loadConfig()).providers;
        await this.selectAgentInternal(webview, agent, providers);
        // Automatically load sessions for the selected agent
        await this.loadSessionsAndSend(webview, agent.id);
        return;
      }
      case 'selectSession': {
        this.openConversation(webview, msg.sessionId);
        // Load and send the session messages
        if (this.currentAgent) {
          await this.loadSessionMessagesAndSend(webview, this.currentAgent.id, msg.sessionId);
        }
        return;
      }
      case 'createSession': {
        this.openConversation(webview, null);
        this.post(webview, { type: 'contextUsage', usage: null });
        return;
      }
      case 'deleteSession': {
        try {
          if (this.currentAgent) {
            await deleteSession(this.currentAgent.id, msg.sessionId);
            if (this.currentSessionId === msg.sessionId) {
              this.controller?.abort();
              this.openConversation(webview, null);
              this.post(webview, { type: 'contextUsage', usage: null });
            }
            await this.loadSessionsAndSend(webview, this.currentAgent.id);
          }
        } catch (err) {
          vscode.window.showErrorMessage(vscode.l10n.t('Failed to delete conversation: {0}', String(err)));
        }
        return;
      }
      case 'getSettingsData':
        void this.sendSettingsData(webview);
        return;
      case 'saveConfig':
        try {
          const idError = validateProjectIds(msg.config.projects || []);
          if (idError) {
            vscode.window.showErrorMessage(idError);
            return;
          }
          // The Projects form is hidden in this surface, but any tab that
          // round-trips the whole config comes through here — so the same
          // repository-URL rule the web server enforces applies.
          for (const project of msg.config.projects || []) {
            const repoUrlError = validateRepositoryUrl(project.repositoryUrl || '');
            if (repoUrlError) {
              vscode.window.showErrorMessage(`Project "${project.name}": ${repoUrlError}`);
              return;
            }
          }
          await saveConfig(msg.config);
          void this.loadAgentsAndSend(webview);
          void this.sendSettingsData(webview);
        } catch (err) {
          vscode.window.showErrorMessage(vscode.l10n.t('Failed to save config: {0}', String(err)));
        }
        return;
      case 'saveAgent':
        try {
          const agents = await loadAgents();
          const existingIdx = agents.findIndex((a) => a.id === msg.agent.id);
          if (existingIdx !== -1) {
            agents[existingIdx] = msg.agent;
          } else {
            agents.push(msg.agent);
          }
          await saveAgents(agents);
          void this.loadAgentsAndSend(webview);
          void this.sendSettingsData(webview);
        } catch (err) {
          vscode.window.showErrorMessage(vscode.l10n.t('Failed to save agent: {0}', String(err)));
        }
        return;
      case 'deleteAgent':
        try {
          let agents = await loadAgents();
          agents = agents.filter((a) => a.id !== msg.agentId);
          await saveAgents(agents);
          void this.loadAgentsAndSend(webview);
          void this.sendSettingsData(webview);
        } catch (err) {
          vscode.window.showErrorMessage(vscode.l10n.t('Failed to delete agent: {0}', String(err)));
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
          void this.loadAgentsAndSend(webview);
          void this.sendSettingsData(webview);
        } catch (err) {
          vscode.window.showErrorMessage(vscode.l10n.t('Failed to save plugin source: {0}', String(err)));
        }
        return;
      case 'deletePluginSource':
        try {
          await deleteSource(msg.sourceId);
          void this.loadAgentsAndSend(webview);
          void this.sendSettingsData(webview);
        } catch (err) {
          vscode.window.showErrorMessage(vscode.l10n.t('Failed to delete plugin source: {0}', String(err)));
        }
        return;
      case 'refreshPluginSource':
        try {
          this.post(webview, { type: 'refreshingPlugin', sourceId: msg.sourceId });
          const outcome = await refreshSource(msg.sourceId);
          void this.loadAgentsAndSend(webview);
          void this.sendSettingsData(webview);
          this.post(webview, { type: 'refreshPluginOutcome', outcome });
        } catch (err) {
          vscode.window.showErrorMessage(vscode.l10n.t('Failed to refresh plugin source: {0}', String(err)));
          this.post(webview, {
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
          void this.loadAgentsAndSend(webview);
          void this.sendSettingsData(webview);
        } catch (err) {
          vscode.window.showErrorMessage(vscode.l10n.t('Failed to save MCP server: {0}', String(err)));
        }
        return;
      case 'deleteMcpServer':
        try {
          await deleteMcpServer(msg.serverId);
          void this.loadAgentsAndSend(webview);
          void this.sendSettingsData(webview);
        } catch (err) {
          vscode.window.showErrorMessage(vscode.l10n.t('Failed to delete MCP server: {0}', String(err)));
        }
        return;
      case 'authenticateMcpServer':
        try {
          await authenticateMcpServer(msg.serverId);
          void this.loadAgentsAndSend(webview);
          void this.sendSettingsData(webview);
          this.post(webview, { type: 'mcpAuthOutcome', serverId: msg.serverId, ok: true });
        } catch (err) {
          this.post(webview, {
            type: 'mcpAuthOutcome',
            serverId: msg.serverId,
            ok: false,
            error: String(err),
          });
        }
        return;
      case 'revokeMcpAuth':
        try {
          await revokeMcpAuth(msg.serverId);
          void this.loadAgentsAndSend(webview);
          void this.sendSettingsData(webview);
          this.post(webview, { type: 'mcpAuthOutcome', serverId: msg.serverId, ok: true });
        } catch (err) {
          this.post(webview, {
            type: 'mcpAuthOutcome',
            serverId: msg.serverId,
            ok: false,
            error: String(err),
          });
        }
        return;
      case 'fetchModels':
        try {
          const saved = msg.provider ? (await loadConfig()).providers.find((p) => p.name === msg.provider) : undefined;
          const result = await harness.fetchProviderModels(
            saved ?? { type: msg.providerType, endpoint: msg.endpoint, apiKey: msg.apiKey },
          );
          this.post(webview, { type: 'modelsFetched', result });
        } catch (err) {
          this.post(webview, {
            type: 'modelsFetched',
            result: { ok: false, error: String(err) },
          });
        }
        return;
      case 'setReasoning':
        if (!this.currentAgent) return;
        if (this.currentSessionId)
          await updateSessionReasoning({ agentId: this.currentAgent.id, id: this.currentSessionId }, msg.value);
        else this.newReasoning = msg.value;
        harness.reasoningChanged(this.currentAgent.id);
        return;
      case 'fetchReasoning': {
        const saved = (await loadConfig()).providers.find((p) => p.name === msg.provider);
        const menu = saved && (await harness.modelReasoning(saved, msg.model).catch(() => null));
        this.post(webview, { type: 'reasoningFetched', provider: msg.provider, model: msg.model, levels: menu?.levels ?? [], current: menu?.current ?? '', window: saved ? await harness.contextWindow(saved, msg.model) : null });
        return;
      }
      case 'fetchWindows': {
        const [config, all] = await Promise.all([loadConfig(), loadAgents()]);
        this.post(webview, { type: 'windowsFetched', windows: await harness.agentWindows(all, config.providers) });
        return;
      }
      case 'fetchMcpServerTools':
        try {
          const tools = await listMcpServerTools(msg.serverId);
          this.post(webview, { type: 'mcpServerToolsFetched', serverId: msg.serverId, tools });
        } catch (err) {
          this.post(webview, {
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
          this.post(webview, { type: 'acpRegistryFetched', result: { ok: true, agents } });
        } catch (err) {
          this.post(webview, { type: 'acpRegistryFetched', result: { ok: false, error: String(err) } });
        }
        return;
      case 'installAcpAgent':
        try {
          const agents = await fetchAcpRegistry();
          const preset = agents.find((a) => a.id === msg.agentId);
          if (!preset) throw new Error(`unknown ACP agent "${msg.agentId}"`);
          const installed = await installAcpAgent(preset, (line) =>
            this.post(webview, { type: 'acpInstallProgress', agentId: msg.agentId, line }),
          );
          this.post(webview, { type: 'acpInstallResult', agentId: msg.agentId, ok: true, ...installed });
        } catch (err) {
          this.post(webview, { type: 'acpInstallResult', agentId: msg.agentId, ok: false, error: String(err) });
        }
        return;
    }
  }

  private resolveAllPending(decision: ConfirmDecision): void {
    for (const resolve of this.pendingConfirms.values()) resolve(decision);
    this.pendingConfirms.clear();
  }

  private async handleStart(
    webview: vscode.Webview,
    prompt: string,
    attachments?: Array<{ name: string; mime: string; base64: string }>,
    queueId?: string,
  ): Promise<void> {
    await this.readyController(webview)?.start(prompt, this.callbacks(webview), attachments, queueId);
  }

  /** The controller of the open conversation; null, with the error shown, when something is missing. */
  private readyController(webview: vscode.Webview): ChatSessionController | null {
    const workspaceFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!workspaceFolder) {
      this.post(webview, {
        type: 'error',
        ...codedMessage('error.noFolder'),
      });
      return null;
    }

    if (!this.currentAgent || !this.currentProvider || !this.currentTools) {
      this.post(webview, {
        type: 'error',
        ...codedMessage('error.noAgent'),
      });
      return null;
    }

    if (this.controllerStale && !this.controller?.isRunning) {
      this.controller = null;
      this.controllerStale = false;
    }
    if (!this.controller) {
      this.controller = new ChatSessionController({
        agent: this.currentAgent,
        provider: this.currentProvider,
        tools: this.currentTools,
        workingDir: workspaceFolder,
        sessionId: this.currentSessionId ?? undefined,
        newReasoning: () => this.newReasoning,
      });
    }

    return this.controller;
  }

  private callbacks(webview: vscode.Webview): ChatCallbacks {
    return {
      onModel: (model) => this.post(webview, { type: 'model', model }),
      onChunk: (text) => this.post(webview, { type: 'chunk', text }),
      onThinking: (text) => this.post(webview, { type: 'thinking', text }),
      onToolDraft: (draft) => this.post(webview, { type: 'tool_draft', ...draft }),
      onToolCall: (id, name, args) => this.post(webview, { type: 'tool_call', id, name, args }),
      onToolResult: (id, content) => this.post(webview, { type: 'tool_result', id, content }),
      askConfirm: (id, toolName, args) =>
        new Promise<ConfirmDecision>((resolve) => {
          this.pendingConfirms.set(id, resolve);
          this.post(webview, { type: 'permission_request', id, toolName, args });
        }),
      onError: (message) => {
        this.resolveAllPending('reject');
        this.post(webview, { type: 'error', message });
      },
      onDone: () => {
        this.resolveAllPending('reject');
        this.post(webview, { type: 'done' });
        if (this.controller) this.postContextUsage(webview, this.controller.getContextUsage());
      },
      onContext: (usage) => this.post(webview, { type: 'contextUsage', usage }),
      onCompaction: (event) => this.post(webview, { type: 'compaction', event }),
      onQueueSent: (ids) => this.post(webview, { type: 'queueSent', ids }),
      onQueueReturned: (ids) => this.post(webview, { type: 'queueReturned', ids }),
      onSessionCreated: (sessionId: string) => {
        this.currentSessionId = sessionId;
        void this.loadSessionsAndSend(webview, this.currentAgent!.id);
      },
    };
  }

  /** Later than the call: dropped when another conversation is open by then. */
  private postContextUsage(
    webview: vscode.Webview,
    asked: Promise<MeteredUsage | null> | undefined,
    sessionId = this.currentSessionId,
  ): void {
    void Promise.resolve(asked ?? null).then((usage) => {
      if (this.currentSessionId === sessionId) this.post(webview, { type: 'contextUsage', usage });
    });
  }

  private post(webview: vscode.Webview, msg: HostToView): void {
    void webview.postMessage(msg);
  }

  private renderHtml(webview: vscode.Webview): string {
    const nonce = randomBytes(16).toString('base64');
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview.js'),
    );
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview.css'),
    );

    const csp = [
      `default-src 'none'`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
      `font-src ${webview.cspSource} data:`,
      `img-src ${webview.cspSource} data:`,
    ].join('; ');

    return /* html */ `<!doctype html>
<html lang="en" data-auto-language="${vscode.env.language}">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${csp}" />
    <title>Caretaker</title>
    <link rel="stylesheet" href="${styleUri}" />
  </head>
  <body>
    <div id="root"></div>
    <script nonce="${nonce}" src="${scriptUri}"></script>
  </body>
</html>`;
  }
}
