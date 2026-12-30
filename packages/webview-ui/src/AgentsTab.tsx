import { useState, useEffect, useCallback } from 'react';
import type { CaretakerConfig, AgentConfig, PluginsFile, McpServerConfig } from 'caretaker-types';
import type { ViewToHost, HostToView, ModelsResult } from './bridge.js';
import { ToolPolicyPicker, type ServerToolsState } from './ToolPolicyPicker.js';
import { externalRunnerFields, stateFromAgent, toAgentFields, type PolicyState } from './tool_policy.js';
import FolderPicker from './FolderPicker.js';
import { WarningIcon, EditIcon, DeleteIcon } from './icons.js';

interface AgentsTabProps {
  config: CaretakerConfig;
  agents: AgentConfig[];
  pluginsFile: PluginsFile;
  mcpServersFile: { servers: McpServerConfig[] };
  availableTools: string[];
  modelsResult: ModelsResult | null;
  setModelsResult: (res: ModelsResult | null) => void;
  postMessage: (msg: ViewToHost) => void;
}

export function AgentsTab({
  config,
  agents,
  pluginsFile,
  mcpServersFile,
  availableTools,
  modelsResult,
  setModelsResult,
  postMessage,
}: AgentsTabProps) {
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
      if (!msg || typeof msg !== 'object' || msg.type !== 'mcpServerToolsFetched') return;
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
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const providerType = config.providers.find(p => p.name === provider)?.type ?? 'openai';
  const isClaudeCode = providerType === 'claude-code';
  const isAcp = providerType === 'acp';
  // External runners (claude-code, acp) own their tools/loop: the native
  // pickers and model listing don't apply and are hidden (UI/runtime parity).
  const isExternalRunner = isClaudeCode || isAcp;
  const enabledServers = mcpServersFile.servers.filter(s => s.enabled);

  // When model fetch returns, stop loading
  useEffect(() => {
    if (modelsResult) {
      setFetchingModels(false);
      if (!modelsResult.ok) {
        setErrorMsg(`Failed to fetch models: ${modelsResult.error}`);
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

    // Pre-check some standard tools by default (e.g. read_file, grep_search)
    setPolicy(stateFromAgent(availableTools.filter(t => t === 'read_file' || t === 'grep_search'), []));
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

    setPolicy(stateFromAgent(agent.allowedTools, agent.confirmTools ?? []));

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

  const cancelForm = () => {
    setIsCreating(false);
    setEditingAgent(null);
    setModelsResult(null);
    setErrorMsg(null);
  };

  const fetchModelsList = () => {
    const selectedProv = config.providers.find(p => p.name === provider);
    if (!selectedProv) {
      setErrorMsg('Please select a valid provider first.');
      return;
    }
    setFetchingModels(true);
    setModelsResult(null);
    setErrorMsg(null);
    postMessage({
      type: 'fetchModels',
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
      setErrorMsg('Name is required.');
      return;
    }
    if (!provider) {
      setErrorMsg('Provider is required.');
      return;
    }
    if (!trimmedModel && !isAcp) {
      // For ACP agents the model is chosen by the agent server itself; the
      // field is only an optional label (shown in task threads).
      setErrorMsg('Model is required.');
      return;
    }
    if (trimmedWorkingDir) {
      // Basic check for absolute path style (starts with / or [A-Z]:\)
      if (!trimmedWorkingDir.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(trimmedWorkingDir)) {
        setErrorMsg('Working Directory must be an absolute path.');
        return;
      }
    }

    const duplicate = agents.find(a => a.name.toLowerCase() === trimmedName.toLowerCase());
    if (isCreating && duplicate) {
      setErrorMsg(`An agent named "${trimmedName}" already exists.`);
      return;
    }
    if (editingAgent && editingAgent.name !== trimmedName && duplicate) {
      setErrorMsg(`An agent named "${trimmedName}" already exists.`);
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
        ...externalRunnerFields(previous, mcpServers, mcpServersFile.servers.map(s => s.id)),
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

  const showForm = isCreating || editingAgent !== null;

  return (
    <div className="tab-pane agents-tab">
      <div className="tab-pane__header">
        <h3>Agents</h3>
        {!showForm && (
          <button className="btn btn--primary btn--xs" onClick={startCreate}>
            + Add Agent
          </button>
        )}
      </div>

      {errorMsg && <div className="validation-error"><WarningIcon size={13} /> {errorMsg}</div>}

      {showForm ? (
        <div className="glass-form">
          <h4>{isCreating ? 'Create Agent' : `Edit Agent: ${editingAgent?.name}`}</h4>
          
          <div className="glass-form__body">
            <div className="form-group">
            <label htmlFor="agent-name">Agent Name</label>
            <input
              id="agent-name"
              type="text"
              placeholder="e.g. Senior Architect"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label htmlFor="agent-prompt">System Prompt</label>
            <textarea
              id="agent-prompt"
              rows={4}
              placeholder="System prompt to guide the agent's behavior..."
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
            />
          </div>

          <div className="form-row">
            <div className="form-group">
              <label htmlFor="agent-provider">Provider</label>
              <select
                id="agent-provider"
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
              >
                <option value="" disabled>-- Select Provider --</option>
                {config.providers.map(p => (
                  <option key={p.name} value={p.name}>{p.name}</option>
                ))}
              </select>
            </div>

            {!isExternalRunner && (
              <div className="form-group">
                <label htmlFor="agent-turns">Max Turns</label>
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
            <label htmlFor="agent-model">Model</label>
            <div className="input-with-action">
              {!isExternalRunner && modelsResult?.ok ? (
                <select
                  id="agent-model"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                >
                  <option value="">-- Select Model --</option>
                  {modelsResult.ids.map(id => (
                    <option key={id} value={id}>{id}</option>
                  ))}
                </select>
              ) : (
                <input
                  id="agent-model"
                  type="text"
                  placeholder={isClaudeCode ? 'sonnet | opus | haiku (or full model id)' : isAcp ? 'optional — label shown in task threads' : 'e.g. claude-3-5-sonnet-latest'}
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                />
              )}
              {!isExternalRunner && (
                <button
                  type="button"
                  className="btn btn--secondary btn--xs"
                  disabled={fetchingModels || !provider}
                  onClick={fetchModelsList}
                >
                  {fetchingModels ? '...' : 'Fetch'}
                </button>
              )}
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="agent-dir">Working Directory (Absolute Path - Optional)</label>
            <FolderPicker
              id="agent-dir"
              placeholder="e.g. /home/user/my-project"
              value={workingDir}
              onChange={setWorkingDir}
            />
          </div>

          {isClaudeCode ? (
            /* Permission mode + strict-MCP toggle (replace the tool/plugins pickers, ignored at runtime) */
            <>
            <div className="form-group">
              <label htmlFor="agent-permission-mode">Permission Mode</label>
              <select
                id="agent-permission-mode"
                value={permissionMode}
                onChange={(e) => setPermissionMode(e.target.value)}
              >
                <option value="">Auto (Claude Code default from ~/.claude/settings.json)</option>
                {['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan'].map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--vscode-descriptionForeground)', lineHeight: '1.4', margin: '4px 0 0' }}>
                Claude Code uses its own tools and permissions. Uses your local Claude Code session;
                Anthropic may bill programmatic use as extra usage.
              </p>
            </div>
            <div className="form-group">
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={strictMcp}
                  onChange={(e) => setStrictMcp(e.target.checked)}
                />
                Strict MCP config
              </label>
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--vscode-descriptionForeground)', lineHeight: '1.4', margin: '4px 0 0' }}>
                Off (default): merge your native ~/.claude MCP servers with caretaker's — e.g. add a{' '}
                <code>caretaker mcp</code> stdio server to ~/.claude for task tools in chat. On: use only
                caretaker's servers (--strict-mcp-config).
              </p>
            </div>
            </>
          ) : isAcp ? (
            /* ACP agents own their tools and permissions; the native pickers don't apply. */
            <>
            <div className="form-group">
              <label htmlFor="agent-acp-mode">Session mode (Optional)</label>
              <input
                id="agent-acp-mode"
                type="text"
                placeholder="e.g. acceptEdits | bypassPermissions (agent-specific)"
                value={acpMode}
                onChange={(e) => setAcpMode(e.target.value)}
              />
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--vscode-descriptionForeground)', lineHeight: '1.4', margin: '4px 0 0' }}>
                Pins the agent to one of its own permission modes at session start (session/set_mode).
                Unknown modes are ignored with a warning; autonomous task runs ignore this.
              </p>
            </div>
            <div className="form-group">
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--vscode-descriptionForeground)', lineHeight: '1.4', margin: '4px 0 0' }}>
                ACP agents use the agent's own tools and permission model. When the agent asks for
                permission, caretaker shows a confirmation card in interactive chats; unattended runs
                (scheduler, tasks) are auto-approved with the task policy applied.
              </p>
            </div>
            </>
          ) : (
            <>
              {/* Tools Selection: builtins and MCP server tools, off / allow / ask each */}
              <div className="form-group">
                <label>Tools</label>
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
                  <label>Mounted Plugins</label>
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

          {/* MCP Servers Selection — external runners only; native agents pick
              server tools in the Tools picker above. */}
          {isExternalRunner && mcpServersFile.servers.length > 0 && (
            <div className="form-group">
              <label>Mounted MCP Servers</label>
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
              Cancel
            </button>
            <button className="btn btn--primary" onClick={validateAndSave}>
              Save
            </button>
          </div>
        </div>
      ) : (
        <div className="settings-list">
          {agents.length === 0 ? (
            <p className="empty-message">No agents configured. Add one to define your assistant.</p>
          ) : (
            agents.map((agent) => (
              <div key={agent.id} className="settings-card">
                <div className="settings-card__body">
                  <div className="settings-card__title">
                    {agent.name}
                    {agent.pluginId && (
                      <span className="settings-card__badge-managed" title="Managed by a plugin sync">
                        Managed
                      </span>
                    )}
                  </div>
                  <div className="settings-card__subtitle">
                    {agent.provider} • {agent.model}
                  </div>
                  <div className="settings-card__metadata">
                    Turns: {agent.maxTurns || 30} • Tools: {agent.allowedTools.length}
                    {agent.plugins && agent.plugins.length > 0 && ` • Plugins: ${agent.plugins.length}`}
                    {agent.mcpServers && agent.mcpServers.length > 0 && ` • MCP: ${agent.mcpServers.length}`}
                  </div>
                </div>
                <div className="settings-card__actions">
                  <button
                    className="icon-btn"
                    onClick={() => startEdit(agent)}
                    title="Edit agent"
                  >
                    <EditIcon size={13} />
                  </button>
                  <button
                    className="icon-btn icon-btn--danger"
                    onClick={() => deleteAgent(agent.id)}
                    title="Delete agent"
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
