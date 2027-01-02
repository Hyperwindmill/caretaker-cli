import { useState, useEffect, useCallback } from 'react';
import type { CaretakerConfig, AgentConfig, PluginsFile, McpServerConfig , CompactionSetting } from 'caretaker-types';
import type { ViewToHost, HostToView, ModelsResult } from './bridge.js';
import { ModeControl, ToolPolicyPicker, type ServerToolsState } from './ToolPolicyPicker.js';
import { CANVAS_POLICY, TERMINAL_POLICY, WAKE_POLICY, chatToolModes, externalRunnerFields, stateFromAgent, toAgentFields, withChatTools, type ChatToolModes, type PolicyState } from './tool_policy.js';
import FolderPicker from './FolderPicker.js';
import { WarningIcon, EditIcon, DeleteIcon } from './icons.js';
import { Trans, useTranslation } from 'react-i18next';
import { fromOwnChoice, judges, ownChoice, type OwnChoice } from './supervisor_utils.js';
import { CompactionField, useWindows } from './CompactionField.js';
import { DEFAULT_COMPACTION, isDead } from './compaction_state.js';
import { ReasoningDefault } from './ReasoningSelect.js';
import { TAGS } from './i18n/tags.js';

interface AgentsTabProps {
  config: CaretakerConfig;
  agents: AgentConfig[];
  pluginsFile: PluginsFile;
  mcpServersFile: { servers: McpServerConfig[] };
  availableTools: string[];
  modelsResult: ModelsResult | null;
  setModelsResult: (res: ModelsResult | null) => void;
  postMessage: (msg: ViewToHost) => void;
  /** Where chats have a supervisor (not in VSCode). */
  showSupervisor?: boolean;
  /** Where chats can run in Docker (not in VSCode). */
  showDocker?: boolean;
  /** Opens the form of this agent. */
  editAgentId?: string;
}

/** Suggested when chats are put in Docker with no image: the current Node LTS. */
const DOCKER_IMAGE = 'node:26';

export function AgentsTab({
  config,
  agents,
  pluginsFile,
  mcpServersFile,
  availableTools,
  modelsResult,
  setModelsResult,
  postMessage,
  showSupervisor = false,
  showDocker = false,
  editAgentId,
}: AgentsTabProps) {
  const { t } = useTranslation();
  const [editingAgent, setEditingAgent] = useState<AgentConfig | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  // Form states
  const [name, setName] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [provider, setProvider] = useState('');
  const [model, setModel] = useState('');
  const [maxTurns, setMaxTurns] = useState(30);
  const [workingDir, setWorkingDir] = useState('');
  const [permissionMode, setPermissionMode] = useState('');
  const [acpMode, setAcpMode] = useState('');
  const [strictMcp, setStrictMcp] = useState(false);
  const [reasoning, setReasoning] = useState('');
  const [compaction, setCompaction] = useState<CompactionSetting | undefined>();
  const [levels, setLevels] = useState<Extract<HostToView, { type: 'reasoningFetched' }> | null>(null);
  const [docker, setDocker] = useState<NonNullable<AgentConfig['chatDocker']>>({});
  const [supervisor, setSupervisor] = useState<OwnChoice>(ownChoice(undefined));
  const turnDocker = (enabled: boolean) =>
    setDocker((d) => ({ ...d, enabled, ...(enabled && !d.image?.trim() ? { image: DOCKER_IMAGE } : {}) }));

  // Native agents' tool policy (builtins + MCP server tools), see tool_policy.ts.
  const [policy, setPolicy] = useState<PolicyState>({});
  // serverId -> its tool list as last fetched from the host (shared across edits).
  const [serverTools, setServerTools] = useState<Record<string, ServerToolsState>>({});

  // Selected plugins: record pluginName -> true/false
  const [selectedPlugins, setSelectedPlugins] = useState<Record<string, boolean>>({});

  // External-runner agents only: mounted MCP servers, serverId -> true/false.
  // Native agents derive mcpServers from the tool policy on save.
  const [selectedMcpServers, setSelectedMcpServers] = useState<Record<string, boolean>>({});

  useEffect(() => {
    function handle(event: MessageEvent<unknown>): void {
      const msg = event.data as HostToView;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'reasoningFetched') setLevels(msg);
      if (msg.type !== 'mcpServerToolsFetched') return;
      setServerTools((prev) => ({
        ...prev,
        [msg.serverId]: msg.error ? { error: msg.error } : { tools: msg.tools },
      }));
    }
    window.addEventListener('message', handle);
    return () => window.removeEventListener('message', handle);
  }, []);

  const fetchServerTools = useCallback(
    (serverId: string) => {
      setServerTools((prev) => ({ ...prev, [serverId]: { loading: true } }));
      postMessage({ type: 'fetchMcpServerTools', serverId });
    },
    [postMessage],
  );

  const [fetchingModels, setFetchingModels] = useState(false);
  // Of an external agent: a native one has them in the picker.
  const [chatTools, setChatTools] = useState<ChatToolModes>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const providerType = config.providers.find(p => p.name === provider)?.type ?? 'openai';
  const isClaudeCode = providerType === 'claude-code';
  const isAcp = providerType === 'acp';
  // The saved judge is no choice any more: its agent is gone or changed provider.
  const supervisorGone =
    supervisor.judge.startsWith('agent:') &&
    !judges(agents, config.providers).some((a) => `agent:${a.id}` === supervisor.judge);
  // External runners (claude-code, acp) own their tools/loop: the native
  // pickers and model listing don't apply and are hidden (UI/runtime parity).
  const isExternalRunner = isClaudeCode || isAcp;
  const enabledServers = mcpServersFile.servers.filter(s => s.enabled);

  // The levels depend on the model: read once the list of models is there, and at
  // each change of it. Claude Code has a fixed list and no button.
  const formOpen = isCreating || editingAgent !== null;
  const levelsOf = isClaudeCode ? '' : model.trim();
  const askLevels = formOpen && (isClaudeCode || (!!modelsResult?.ok && (isAcp || !!levelsOf)));
  useEffect(() => {
    if (askLevels) postMessage({ type: 'fetchReasoning', provider, model: levelsOf });
    else setLevels(null);
  }, [askLevels, provider, levelsOf, postMessage]);
  const windows = useWindows(postMessage, agents);
  const edited = editingAgent && agents.find((a) => a.id === editingAgent.id);
  // Undefined: not asked yet for the model in the form.
  const modelWindow = isExternalRunner
    ? undefined
    : levels?.provider === provider && levels.model === model.trim()
      ? levels.window
      : edited?.provider === provider && edited.model === model.trim()
        ? windows[edited.id]
        : undefined;
  const known = askLevels && levels?.provider === provider && levels.model === levelsOf ? levels : null;

  // When model fetch returns, stop loading
  useEffect(() => {
    if (modelsResult) {
      setFetchingModels(false);
      if (!modelsResult.ok) {
        setErrorMsg(t('agents.fetchFailed', { error: modelsResult.error }));
      }
    }
  }, [modelsResult]);

  const startCreate = () => {
    setIsCreating(true);
    setEditingAgent(null);
    setName('');
    setSystemPrompt('');
    const defaultProvider = config.providers[0]?.name || '';
    setProvider(defaultProvider);
    setModel('');
    setMaxTurns(30);
    setWorkingDir('');
    setPermissionMode('');
    setAcpMode('');
    setStrictMcp(false);
    setReasoning('');
    setCompaction(undefined);
    setSupervisor(ownChoice(undefined));
    setDocker({});

    // Pre-check some standard tools by default (e.g. read_file, grep_search)
    // and the canvases. An external agent starts without them.
    setChatTools({});
    setPolicy(stateFromAgent(availableTools.filter(tool => ['read_file', 'grep_search', CANVAS_POLICY, TERMINAL_POLICY].includes(tool)), []));
    setSelectedPlugins({});
    setSelectedMcpServers({});
    setModelsResult(null);
    setErrorMsg(null);
  };

  const startEdit = (agent: AgentConfig) => {
    setEditingAgent(agent);
    setIsCreating(false);
    setName(agent.name);
    setSystemPrompt(agent.systemPrompt);
    setProvider(agent.provider);
    setModel(agent.model);
    setMaxTurns(agent.maxTurns || 30);
    setWorkingDir(agent.workingDir || '');
    setPermissionMode(agent.permissionMode ?? '');
    setAcpMode(agent.acpMode ?? '');
    setStrictMcp(agent.strictMcp ?? false);
    setReasoning(agent.reasoning ?? '');
    setCompaction(agent.compaction);
    setSupervisor(ownChoice(agent.supervisor));
    setDocker(agent.chatDocker ?? {});

    setPolicy(stateFromAgent(agent.allowedTools, agent.confirmTools ?? []));
    setChatTools(chatToolModes(agent.allowedTools, agent.confirmTools ?? []));

    const initialPlugins: Record<string, boolean> = {};
    pluginsFile.plugins.forEach(p => {
      initialPlugins[p.name] = agent.plugins?.includes(p.name) || false;
    });
    setSelectedPlugins(initialPlugins);

    const initialMcp: Record<string, boolean> = {};
    mcpServersFile.servers.forEach(s => {
      initialMcp[s.id] = agent.mcpServers?.includes(s.id) || false;
    });
    setSelectedMcpServers(initialMcp);

    setModelsResult(null);
    setErrorMsg(null);
  };

  useEffect(() => {
    const agent = agents.find((a) => a.id === editAgentId);
    if (agent) startEdit(agent);
    // Only when the tab opens.
  }, []);

  const cancelForm = () => {
    setIsCreating(false);
    setEditingAgent(null);
    setModelsResult(null);
    setErrorMsg(null);
  };

  // The list is of one provider only.
  const changeProvider = (name: string) => {
    setProvider(name);
    setModelsResult(null);
  };

  const fetchModelsList = () => {
    const selectedProv = config.providers.find(p => p.name === provider);
    if (!selectedProv) {
      setErrorMsg(t('agents.providerFirst'));
      return;
    }
    setFetchingModels(true);
    setModelsResult(null);
    setErrorMsg(null);
    postMessage({
      type: 'fetchModels',
      ...(isAcp ? { provider: selectedProv.name } : {}),
      providerType: selectedProv.type,
      endpoint: selectedProv.endpoint,
      apiKey: selectedProv.apiKey,
    });
  };

  const validateAndSave = () => {
    const trimmedName = name.trim();
    const trimmedModel = model.trim();
    const trimmedSystemPrompt = systemPrompt.trim();
    const trimmedWorkingDir = workingDir.trim();

    if (!trimmedName) {
      setErrorMsg(t('agents.nameRequired'));
      return;
    }
    if (!provider) {
      setErrorMsg(t('agents.providerRequired'));
      return;
    }
    if (!trimmedModel && !isAcp) {
      // Empty leaves an ACP agent its own model.
      setErrorMsg(t('agents.modelRequired'));
      return;
    }
    if (trimmedWorkingDir) {
      // Basic check for absolute path style (starts with / or [A-Z]:\)
      if (!trimmedWorkingDir.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(trimmedWorkingDir)) {
        setErrorMsg(t('agents.dirAbsolute'));
        return;
      }
    }

    const duplicate = agents.find(a => a.name.toLowerCase() === trimmedName.toLowerCase());
    if (isCreating && duplicate) {
      setErrorMsg(t('agents.nameTaken', { name: trimmedName }));
      return;
    }
    if (editingAgent && editingAgent.name !== trimmedName && duplicate) {
      setErrorMsg(t('agents.nameTaken', { name: trimmedName }));
      return;
    }

    // Assemble allowedTools, confirmTools and plugins. External-runner agents (claude-code,
    // acp) ignore these at runtime (they use the agent's own tool/permission system) — for an
    // existing agent being edited, preserve its previously stored values verbatim instead of
    // wiping them from the (hidden) picker state; a brand-new one just gets empty arrays.
    const previous = {
      allowedTools: editingAgent?.allowedTools ?? [],
      confirmTools: editingAgent?.confirmTools ?? [],
      mcpServers: editingAgent?.mcpServers ?? [],
    };
    let toolFields: { allowedTools: string[]; confirmTools: string[]; mcpServers: string[] };
    if (isExternalRunner) {
      // External runners pick servers from the checkbox list; their tool lists
      // are kept verbatim minus the entries of servers they no longer mount.
      const mcpServers = Object.keys(selectedMcpServers).filter(s => selectedMcpServers[s]);
      toolFields = {
        ...withChatTools(
          externalRunnerFields(previous, mcpServers, mcpServersFile.servers.map(s => s.id)),
          chatTools,
        ),
        mcpServers,
      };
    } else {
      toolFields = toAgentFields(policy, {
        builtinTools: availableTools,
        displayedServers: enabledServers.map(s => s.id),
        previous,
      });
    }
    const pluginsList = isExternalRunner
      ? editingAgent?.plugins ?? []
      : Object.keys(selectedPlugins).filter(p => selectedPlugins[p]);

    const finalAgent: AgentConfig = {
      id: editingAgent ? editingAgent.id : `agent-${Math.random().toString(36).substring(2, 10)}`,
      name: trimmedName,
      systemPrompt: trimmedSystemPrompt,
      provider,
      model: trimmedModel,
      allowedTools: toolFields.allowedTools,
      confirmTools: toolFields.confirmTools,
      plugins: pluginsList,
      mcpServers: toolFields.mcpServers,
      maxTurns,
      ...(trimmedWorkingDir ? { workingDir: trimmedWorkingDir } : {}),
      ...(isClaudeCode && permissionMode ? { permissionMode } : {}),
      ...(isAcp && acpMode.trim() ? { acpMode: acpMode.trim() } : {}),
      ...(isClaudeCode && strictMcp ? { strictMcp: true } : {}),
      ...(reasoning ? { reasoning } : {}),
      // Kept for an external agent too: its provider may change again.
      ...(compaction ? { compaction } : {}),
      ...fromOwnChoice(supervisor),
      ...(docker.enabled || docker.image?.trim() || docker.network === false
        ? { chatDocker: { ...docker, image: docker.image?.trim() || undefined } }
        : {}),
      // Preserve plugin-managed properties
      ...(editingAgent?.pluginId ? { pluginId: editingAgent.pluginId } : {}),
      ...(editingAgent?.pluginScopedName ? { pluginScopedName: editingAgent.pluginScopedName } : {}),
    };

    postMessage({
      type: 'saveAgent',
      agent: finalAgent,
    });

    setIsCreating(false);
    setEditingAgent(null);
    setModelsResult(null);
    setErrorMsg(null);
  };

  const deleteAgent = (agentId: string) => {
    postMessage({
      type: 'deleteAgent',
      agentId,
    });
  };

  return (
    <div className="tab-pane agents-tab">
      <div className="tab-pane__header">
        <h3>{t('agents.title')}</h3>
        {!formOpen && (
          <button className="btn btn--primary btn--xs" onClick={startCreate}>
            {t('agents.add')}
          </button>
        )}
      </div>

      {errorMsg && <div className="validation-error"><WarningIcon size={13} /> {errorMsg}</div>}

      {formOpen ? (
        <div className="glass-form">
          <h4>{isCreating ? t('agents.createTitle') : t('agents.editTitle', { name: editingAgent?.name })}</h4>
          
          <div className="glass-form__body">
            <div className="form-group">
            <label htmlFor="agent-name">{t('agents.name')}</label>
            <input
              id="agent-name"
              type="text"
              placeholder={t('agents.namePlaceholder')}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label htmlFor="agent-prompt">{t('agents.prompt')}</label>
            <textarea
              id="agent-prompt"
              rows={4}
              placeholder={t('agents.promptPlaceholder')}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
            />
          </div>

          <div className="form-row">
            <div className="form-group">
              <label htmlFor="agent-provider">{t('agents.provider')}</label>
              <select
                id="agent-provider"
                value={provider}
                onChange={(e) => changeProvider(e.target.value)}
              >
                <option value="" disabled>{t('agents.selectProvider')}</option>
                {config.providers.map(p => (
                  <option key={p.name} value={p.name}>{p.name}</option>
                ))}
              </select>
            </div>

            {!isExternalRunner && (
              <div className="form-group">
                <label htmlFor="agent-turns">{t('agents.maxTurns')}</label>
                <input
                  id="agent-turns"
                  type="number"
                  min={1}
                  max={150}
                  value={maxTurns}
                  onChange={(e) => setMaxTurns(parseInt(e.target.value) || 30)}
                />
              </div>
            )}
          </div>

          <div className="form-group">
            <label htmlFor="agent-model">{t('agents.model')}</label>
            <div className="input-with-action">
              {!isClaudeCode && modelsResult?.ok ? (
                <select
                  id="agent-model"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                >
                  <option value="">
                    {!isAcp
                      ? t('agents.selectModel')
                      : modelsResult.current
                        ? t('agents.ownModelNamed', { model: modelsResult.current })
                        : t('agents.ownModel')}
                  </option>
                  {/* What is saved stays in sight also when the list lacks it. */}
                  {model && !modelsResult.ids.includes(model) && <option value={model}>{model}</option>}
                  {modelsResult.ids.map(id => (
                    <option key={id} value={id}>{modelsResult.names?.[id] ?? id}</option>
                  ))}
                </select>
              ) : (
                <input
                  id="agent-model"
                  type="text"
                  placeholder={isClaudeCode ? t('agents.modelClaude') : isAcp ? t('agents.modelAcp') : t('agents.modelPlaceholder')}
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                />
              )}
              {!isClaudeCode && (
                <button
                  type="button"
                  className="btn btn--secondary btn--xs"
                  disabled={fetchingModels || !provider}
                  onClick={fetchModelsList}
                >
                  {fetchingModels ? '...' : t('agents.fetch')}
                </button>
              )}
            </div>
            {isAcp && <small>{t('agents.modelAcpHint')}</small>}
          </div>

          <ReasoningDefault
            levels={known?.levels ?? []}
            current={known?.current ?? ''}
            known={known !== null}
            reading={askLevels && !known}
            chosen={reasoning}
            set={setReasoning}
          />

          {!isExternalRunner && (
            <CompactionField
              id="agent-compaction"
              label={t('compaction.name')}
              value={compaction}
              general={config.compaction ?? DEFAULT_COMPACTION}
              onChange={setCompaction}
              hint={t('compaction.agentHint')}
              warning={
                isDead(compaction ?? config.compaction ?? DEFAULT_COMPACTION, modelWindow)
                  ? t('compaction.agentDead', { model: model.trim() })
                  : null
              }
            />
          )}

          <div className="form-group">
            <label htmlFor="agent-dir">{t('agents.dir')}</label>
            <FolderPicker
              id="agent-dir"
              placeholder={t('agents.dirPlaceholder')}
              value={workingDir}
              onChange={setWorkingDir}
            />
            <small>{t('agents.dirHint')}</small>
          </div>

          {isClaudeCode ? (
            /* Permission mode + strict-MCP toggle (replace the tool/plugins pickers, ignored at runtime) */
            <>
            <div className="form-group">
              <label htmlFor="agent-permission-mode">{t('agents.permissionMode')}</label>
              <select
                id="agent-permission-mode"
                value={permissionMode}
                onChange={(e) => setPermissionMode(e.target.value)}
              >
                <option value="">{t('agents.permissionAuto')}</option>
                {['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan'].map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--vscode-descriptionForeground)', lineHeight: '1.4', margin: '4px 0 0' }}>
                {t('agents.permissionHint')}
              </p>
            </div>
            <div className="form-group">
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={strictMcp}
                  onChange={(e) => setStrictMcp(e.target.checked)}
                />
                {t('agents.strict')}
              </label>
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--vscode-descriptionForeground)', lineHeight: '1.4', margin: '4px 0 0' }}>
                <Trans t={t} i18nKey="agents.strictHint" components={TAGS} />
              </p>
            </div>
            </>
          ) : isAcp ? (
            /* ACP agents own their tools and permissions; the native pickers don't apply. */
            <>
            <div className="form-group">
              <label htmlFor="agent-acp-mode">{t('agents.acpMode')}</label>
              <input
                id="agent-acp-mode"
                type="text"
                placeholder={t('agents.acpModePlaceholder')}
                value={acpMode}
                onChange={(e) => setAcpMode(e.target.value)}
              />
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--vscode-descriptionForeground)', lineHeight: '1.4', margin: '4px 0 0' }}>
                {t('agents.acpModeHint')}
              </p>
            </div>
            <div className="form-group">
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--vscode-descriptionForeground)', lineHeight: '1.4', margin: '4px 0 0' }}>
                {t('agents.acpHint')}
              </p>
            </div>
            </>
          ) : (
            <>
              {/* Tools Selection: builtins and MCP server tools, off / allow / ask each */}
              <div className="form-group">
                <label>{t('agents.tools')}</label>
                <ToolPolicyPicker
                  builtinTools={availableTools}
                  servers={enabledServers}
                  state={policy}
                  onChange={setPolicy}
                  serverTools={serverTools}
                  onFetchServerTools={fetchServerTools}
                />
              </div>

              {/* Plugins Selection */}
              {pluginsFile.plugins.length > 0 && (
                <div className="form-group">
                  <label>{t('agents.mountedPlugins')}</label>
                  <div className="chips-list">
                    {pluginsFile.plugins.map(p => (
                      <label key={p.name} className="chip-item">
                        <input
                          type="checkbox"
                          checked={selectedPlugins[p.name] || false}
                          onChange={(e) => {
                            setSelectedPlugins({
                              ...selectedPlugins,
                              [p.name]: e.target.checked
                            });
                          }}
                        />
                        <span>{p.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {showSupervisor && !isClaudeCode && (
            <div className="form-row">
              <div className="form-group">
                <label htmlFor="agent-supervisor">{t('supervisor.agentAsk')}</label>
                <select
                  id="agent-supervisor"
                  value={supervisor.enabled}
                  onChange={(e) => setSupervisor({ ...supervisor, enabled: e.target.value as OwnChoice['enabled'] })}
                >
                  <option value="general">
                    {t('supervisor.general', { value: t(config.supervisor?.enabled ? 'supervisor.name' : 'supervisor.askMe') })}
                  </option>
                  <option value="off">{t('supervisor.askMe')}</option>
                  <option value="on">{t('supervisor.name')}</option>
                </select>
                {isAcp && <small>{t('supervisor.acpHint')}</small>}
              </div>
              <div className="form-group">
                <label htmlFor="agent-supervisor-tasks">{t('supervisor.agentTasks')}</label>
                <select
                  id="agent-supervisor-tasks"
                  value={supervisor.tasks}
                  onChange={(e) => setSupervisor({ ...supervisor, tasks: e.target.value as OwnChoice['tasks'] })}
                >
                  <option value="general">
                    {t('supervisor.general', { value: t(config.supervisor?.tasks ? 'supervisor.name' : 'supervisor.allRun') })}
                  </option>
                  <option value="off">{t('supervisor.allRun')}</option>
                  <option value="on">{t('supervisor.name')}</option>
                </select>
              </div>
              <div className="form-group">
                <label htmlFor="agent-supervisor-services">{t('supervisor.agentServices')}</label>
                <select
                  id="agent-supervisor-services"
                  value={supervisor.services}
                  onChange={(e) => setSupervisor({ ...supervisor, services: e.target.value as OwnChoice['services'] })}
                >
                  <option value="general">
                    {t('supervisor.general', { value: t(config.supervisor?.services ? 'supervisor.name' : 'supervisor.allRun') })}
                  </option>
                  <option value="off">{t('supervisor.allRun')}</option>
                  <option value="on">{t('supervisor.name')}</option>
                </select>
              </div>
              <div className="form-group">
                <label htmlFor="agent-supervisor-who">{t('supervisor.who')}</label>
                <select
                  id="agent-supervisor-who"
                  value={supervisor.judge}
                  onChange={(e) => setSupervisor({ ...supervisor, judge: e.target.value as OwnChoice['judge'] })}
                >
                  <option value="general">
                    {t('supervisor.general', {
                      value: agents.find((a) => a.id === config.supervisor?.agentId)?.name ?? t('supervisor.sameModel'),
                    })}
                  </option>
                  <option value="same">{t('supervisor.sameModel')}</option>
                  {judges(agents, config.providers).map((a) => (
                    <option key={a.id} value={`agent:${a.id}`}>
                      {a.name} · {a.model}
                    </option>
                  ))}
                  {supervisorGone && <option value={supervisor.judge}>{supervisor.judge.slice('agent:'.length)}</option>}
                </select>
                {supervisorGone && <small className="form-error">{t('supervisor.failed.unavailable')}</small>}
              </div>
            </div>
          )}

          {/* An external agent has its shell elsewhere: there it can only be turned off. */}
          {showDocker && (!isExternalRunner || docker.enabled) && (
            <div className="form-group">
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                <input type="checkbox" checked={docker.enabled ?? false} onChange={(e) => turnDocker(e.target.checked)} />
                {t('agents.docker')}
              </label>
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--vscode-descriptionForeground)', lineHeight: '1.4', margin: '4px 0 0' }}>
                {isExternalRunner ? t('agents.dockerExternal') : t('agents.dockerHint')}
              </p>
            </div>
          )}
          {showDocker && !isExternalRunner && docker.enabled && (
            <>
              <div className="form-group">
                <label htmlFor="agent-docker-image">{t('agents.dockerImage')}</label>
                <input
                  id="agent-docker-image"
                  type="text"
                  value={docker.image ?? ''}
                  onChange={(e) => setDocker({ ...docker, image: e.target.value })}
                  placeholder={t('projects.dockerPlaceholder')}
                />
                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--vscode-descriptionForeground)', lineHeight: '1.4', margin: '4px 0 0' }}>
                  <Trans t={t} i18nKey="agents.dockerImageHint" components={TAGS} />
                </p>
              </div>
              <div className="form-group">
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={docker.network !== false}
                    onChange={(e) => setDocker({ ...docker, network: e.target.checked ? undefined : false })}
                  />
                  {t('agents.dockerNetwork')}
                </label>
                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--vscode-descriptionForeground)', lineHeight: '1.4', margin: '4px 0 0' }}>
                  {t('agents.dockerNetworkHint')}
                </p>
              </div>
            </>
          )}

          {/* An external agent has its own tools, but these are caretaker's.
              Offered where they exist (not in VSCode). */}
          {isExternalRunner &&
            ([[CANVAS_POLICY, t('agents.canvas'), t('agents.canvasHint')], [WAKE_POLICY, t('agents.wake'), t('agents.wakeHint')], [TERMINAL_POLICY, t('agents.terminal'), t('agents.terminalHint')]] as const)
              .filter(([policy]) => availableTools.includes(policy))
              .map(([policy, label, hint]) => (
                <div key={policy} className="form-group">
                  <label>{label}</label>
                  <div style={{ display: 'flex' }}>
                    <ModeControl value={chatTools[policy] ?? 'off'} disabled={false} label={label} onSet={(mode) => setChatTools((prev) => ({ ...prev, [policy]: mode }))} />
                  </div>
                  <p style={{ fontSize: 'var(--text-sm)', color: 'var(--vscode-descriptionForeground)', lineHeight: '1.4', margin: '4px 0 0' }}>{hint}</p>
                </div>
              ))}

          {/* MCP Servers Selection — external runners only; native agents pick
              server tools in the Tools picker above. */}
          {isExternalRunner && mcpServersFile.servers.length > 0 && (
            <div className="form-group">
              <label>{t('agents.mountedServers')}</label>
              <div className="chips-list">
                {mcpServersFile.servers.map(s => (
                  <label key={s.id} className="chip-item">
                    <input
                      type="checkbox"
                      checked={selectedMcpServers[s.id] || false}
                      onChange={(e) => {
                        setSelectedMcpServers({
                          ...selectedMcpServers,
                          [s.id]: e.target.checked
                        });
                      }}
                    />
                    <span>{s.name}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
          </div>

          <div className="form-actions">
            <button className="btn btn--secondary" onClick={cancelForm}>
              {t('common.cancel')}
            </button>
            <button className="btn btn--primary" onClick={validateAndSave}>
              {t('common.save')}
            </button>
          </div>
        </div>
      ) : (
        <div className="settings-list">
          {agents.length === 0 ? (
            <p className="empty-message">{t('agents.empty')}</p>
          ) : (
            agents.map((agent) => (
              <div key={agent.id} className="settings-card">
                <div className="settings-card__body">
                  <div className="settings-card__title">
                    {agent.name}
                    {agent.pluginId && (
                      <span className="settings-card__badge-managed" title={t('settings.managedHint')}>
                        {t('settings.managed')}
                      </span>
                    )}
                  </div>
                  <div className="settings-card__subtitle">
                    {[agent.provider, agent.model].filter(Boolean).join(' • ')}
                  </div>
                  <div className="settings-card__metadata">
                    {[
                      t('agents.turns', { count: agent.maxTurns || 30 }),
                      t('agents.toolCount', { count: agent.allowedTools.length }),
                      ...(agent.plugins?.length ? [t('agents.pluginCount', { count: agent.plugins.length })] : []),
                      ...(agent.mcpServers?.length ? [t('agents.mcpCount', { count: agent.mcpServers.length })] : []),
                    ].join(' • ')}
                  </div>
                </div>
                <div className="settings-card__actions">
                  <button
                    className="icon-btn"
                    onClick={() => startEdit(agent)}
                    title={t('agents.edit')}
                  >
                    <EditIcon size={13} />
                  </button>
                  <button
                    className="icon-btn icon-btn--danger"
                    onClick={() => deleteAgent(agent.id)}
                    title={t('agents.delete')}
                  >
                    <DeleteIcon size={13} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
