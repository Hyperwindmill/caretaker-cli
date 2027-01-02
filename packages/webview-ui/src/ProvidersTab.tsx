import { useState, useEffect } from 'react';
import type { CaretakerConfig, AgentConfig, ProviderConfig } from 'caretaker-types';
import type { ViewToHost, AcpRegistryResult } from './bridge.js';
import { WarningIcon, EditIcon, DeleteIcon } from './icons.js';
import { mergedSecret } from './secret_field.js';
import { SecretInput } from './SecretInput.js';
import { DEFAULT_URLS, kindOf, typeOf, type ProviderKind } from './provider_kind.js';
import { acpAgentOf, acpUpdateOf, installedVersion, type AcpUpdate } from './acp_preset.js';
import { useTranslation } from 'react-i18next';

const KIND_LABELS = {
  openai: 'providers.typeOpenai',
  'openai-responses': 'providers.typeOpenaiApi',
  anthropic: 'providers.typeAnthropic',
  gemini: 'providers.typeGemini',
  grok: 'providers.typeGrok',
  openrouter: 'providers.typeOpenrouter',
  'claude-code': 'providers.typeClaude',
  acp: 'providers.typeAcp',
} as const satisfies Record<ProviderKind, string>;

const KINDS = Object.keys(KIND_LABELS) as ProviderKind[];

/** Written from the documentation, never used with a real key. */
const UNTRIED: ProviderKind[] = ['gemini', 'grok', 'openrouter'];

interface ProvidersTabProps {
  config: CaretakerConfig;
  agents: AgentConfig[];
  postMessage: (msg: ViewToHost) => void;
  acpRegistry?: AcpRegistryResult | null;
  acpInstall?: {
    agentId: string;
    lines: string[];
    result?: { ok: boolean; command?: string; args?: string[]; env?: Record<string, string>; error?: string };
  } | null;
  resetAcpInstall?: () => void;
}

export function ProvidersTab({
  config,
  agents,
  postMessage,
  acpRegistry = null,
  acpInstall = null,
  resetAcpInstall = () => {},
}: ProvidersTabProps) {
  const { t } = useTranslation();
  const [editingProvider, setEditingProvider] = useState<ProviderConfig | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  // Form states
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ProviderKind>('openai');
  const type = typeOf(kind);
  const [endpoint, setEndpoint] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [removeApiKey, setRemoveApiKey] = useState(false);
  const [command, setCommand] = useState('');
  const [args, setArgs] = useState('');
  // null = not touched: the agent of the provider being edited.
  const [pickedPreset, setPickedPreset] = useState<string | null>(null);
  const [selfLoaded, setSelfLoaded] = useState<string[]>([]);
  const [presetEnv, setPresetEnv] = useState<Record<string, string> | undefined>(undefined);
  const [installing, setInstalling] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  // The provider of the list whose agent is being installed anew.
  const [updating, setUpdating] = useState<{ provider: string; agentId: string } | null>(null);

  const acpAgents = acpRegistry?.ok ? acpRegistry.agents : [];
  const savedPreset = editingProvider ? acpAgentOf(editingProvider, acpAgents) : undefined;
  const presetId = pickedPreset ?? savedPreset ?? 'custom';
  const selectedPreset = acpAgents.find((a) => a.id === presetId);
  const installed = installedVersion(command, presetId);
  const argList = args.trim() ? args.trim().split(/\s+/) : [];
  const formUpdate = acpUpdateOf({ type, command, args: argList, acpAgentId: presetId }, acpAgents);

  // To say which providers are behind. At each opening of the tab: the host keeps
  // the list for a day, and a page can stay open for much longer.
  useEffect(() => {
    if (config.updateCheck !== false && config.providers.some((p) => p.type === 'acp')) {
      postMessage({ type: 'fetchAcpRegistry' });
    }
  }, []);

  useEffect(() => {
    if (type === 'acp' && acpRegistry === null) {
      postMessage({ type: 'fetchAcpRegistry' });
    }
  }, [type, acpRegistry, postMessage]);

  useEffect(() => {
    if (!updating || acpInstall?.agentId !== updating.agentId || !acpInstall.result) return;
    const { ok, command: newCommand, error } = acpInstall.result;
    if (ok && newCommand) saveUpdate(updating.provider, { command: newCommand });
    else setErrorMsg(error || t('providers.installFailed'));
    setUpdating(null);
  }, [acpInstall, updating]);

  useEffect(() => {
    if (acpInstall?.agentId === presetId && acpInstall.result) {
      if (acpInstall.result.ok) {
        if (acpInstall.result.command) setCommand(acpInstall.result.command);
        setArgs((acpInstall.result.args ?? []).join(' '));
        if (acpInstall.result.env) setPresetEnv(acpInstall.result.env);
        setInstalling(false);
      } else {
        setErrorMsg(acpInstall.result.error || t('providers.installFailed'));
        setInstalling(false);
      }
    }
  }, [acpInstall, presetId]);

  /** Only what names the version: the user's own arguments and variables stay. */
  const saveUpdate = (provider: string, change: Pick<ProviderConfig, 'command' | 'args'>) =>
    postMessage({
      type: 'saveConfig',
      config: {
        ...config,
        providers: config.providers.map((p) => (p.name === provider ? { ...p, ...change } : p)),
      },
    });

  const updateAgent = (provider: string, update: AcpUpdate) => {
    setErrorMsg(null);
    if (update.args) {
      saveUpdate(provider, { args: update.args });
      return;
    }
    resetAcpInstall();
    setUpdating({ provider, agentId: update.agentId });
    postMessage({ type: 'installAcpAgent', agentId: update.agentId });
  };

  const applyPreset = (id: string) => {
    setPickedPreset(id);
    // Back to the provider's own agent: what is saved, not the registry's values,
    // or an installed one would have to be installed again.
    if (editingProvider && id === savedPreset) {
      setSelfLoaded(editingProvider.selfLoadedContextFiles ?? []);
      setPresetEnv(editingProvider.env);
      setCommand(editingProvider.command ?? '');
      setArgs((editingProvider.args ?? []).join(' '));
      return;
    }
    if (id === 'custom') {
      setSelfLoaded([]);
      setPresetEnv(undefined);
      return;
    }
    const preset = acpAgents.find((a) => a.id === id);
    if (!preset?.dist) return;
    setSelfLoaded(preset.selfLoadedContextFiles);
    setPresetEnv(preset.dist.env);
    // Registry args/env apply to binary presets too (Antigravity on Linux needs
    // `--uid=` or it aborts at boot); only the command waits for Install/paste.
    setCommand(preset.dist.kind === 'binary' ? '' : preset.dist.command);
    setArgs((preset.dist.args ?? []).join(' '));
  };

  const changeKind = (next: ProviderKind) => {
    setKind(next);
    // One typed by the user stays.
    if (!endpoint.trim() || endpoint === DEFAULT_URLS[kind]) setEndpoint(DEFAULT_URLS[next] ?? '');
  };

  const startEdit = (provider: ProviderConfig) => {
    setEditingProvider(provider);
    setIsCreating(false);
    setName(provider.name);
    setKind(kindOf(provider));
    setEndpoint(provider.endpoint);
    // Never pre-fill a stored secret: empty = keep (see mergedSecret).
    setApiKey('');
    setRemoveApiKey(false);
    setCommand(provider.command || '');
    setArgs((provider.args ?? []).join(' '));
    setPickedPreset(null);
    setSelfLoaded(provider.selfLoadedContextFiles ?? []);
    setPresetEnv(provider.env);
    // The result of an earlier install would be written over the saved command.
    resetAcpInstall();
    setInstalling(false);
    setErrorMsg(null);
  };

  const startCreate = () => {
    setIsCreating(true);
    setEditingProvider(null);
    resetAcpInstall();
    setName('');
    setKind('openai');
    setEndpoint('');
    setApiKey('');
    setRemoveApiKey(false);
    setCommand('');
    setArgs('');
    setPickedPreset(null);
    setSelfLoaded([]);
    setPresetEnv(undefined);
    setInstalling(false);
    setErrorMsg(null);
  };

  const cancelForm = () => {
    setIsCreating(false);
    setEditingProvider(null);
    setPickedPreset(null);
    setSelfLoaded([]);
    setPresetEnv(undefined);
    setInstalling(false);
    setErrorMsg(null);
  };

  const validateAndSave = () => {
    const trimmedName = name.trim();
    const trimmedEndpoint = endpoint.trim();
    const trimmedApiKey = mergedSecret(editingProvider?.apiKey, apiKey, removeApiKey);
    const trimmedCommand = command.trim();
    const isClaudeCode = type === 'claude-code';
    const isAcp = type === 'acp';

    if (!trimmedName) {
      setErrorMsg(t('providers.nameRequired'));
      return;
    }
    if (isAcp) {
      if (!trimmedCommand) {
        setErrorMsg(t('providers.commandRequired'));
        return;
      }
    } else if (!isClaudeCode) {
      if (!trimmedEndpoint) {
        setErrorMsg(t('providers.endpointRequired'));
        return;
      }
      try {
        new URL(trimmedEndpoint);
      } catch {
        setErrorMsg(t('providers.endpointInvalid'));
        return;
      }
    }

    // Name uniqueness check for creation, or if renaming
    const existing = config.providers.find(p => p.name.toLowerCase() === trimmedName.toLowerCase());
    if (isCreating && existing) {
      setErrorMsg(t('providers.nameTaken', { name: trimmedName }));
      return;
    }
    if (editingProvider && editingProvider.name !== trimmedName && existing) {
      setErrorMsg(t('providers.nameTaken', { name: trimmedName }));
      return;
    }

    // Modify caretaker.json
    const updatedProviders = [...config.providers];
    let newProv: ProviderConfig;
    if (isAcp) {
      const p: ProviderConfig = {
        name: trimmedName,
        type: 'acp',
        endpoint: '',
        command: trimmedCommand,
      };
      if (argList.length) p.args = argList;
      if (presetId !== 'custom') p.acpAgentId = presetId;
      // Another agent must not inherit what belonged to the one before.
      const kept = presetId === 'custom' ? editingProvider : null;
      const envToSave = presetEnv ?? kept?.env;
      if (envToSave) p.env = envToSave;
      const selfLoadedToSave = selfLoaded.length ? selfLoaded : kept?.selfLoadedContextFiles;
      if (selfLoadedToSave && selfLoadedToSave.length) p.selfLoadedContextFiles = selfLoadedToSave;
      newProv = p;
    } else if (isClaudeCode) {
      newProv = {
        name: trimmedName,
        type: 'claude-code',
        endpoint: '',
        ...(trimmedCommand ? { command: trimmedCommand } : {}),
      };
    } else {
      newProv = {
        name: trimmedName,
        ...(type === 'anthropic' || type === 'openai-responses' ? { type } : {}),
        endpoint: trimmedEndpoint,
        ...(trimmedApiKey ? { apiKey: trimmedApiKey } : {}),
      };
    }

    if (isCreating) {
      updatedProviders.push(newProv);
    } else if (editingProvider) {
      const idx = updatedProviders.findIndex(p => p.name === editingProvider.name);
      if (idx !== -1) {
        updatedProviders[idx] = newProv;
      }
    }

    postMessage({
      type: 'saveConfig',
      config: {
        ...config,
        providers: updatedProviders,
      },
    });

    setIsCreating(false);
    setEditingProvider(null);
    setErrorMsg(null);
  };

  const deleteProvider = (provName: string) => {
    // Check if any agent depends on this provider
    const dependentAgents = agents.filter(a => a.provider === provName);
    if (dependentAgents.length > 0) {
      const agentNames = dependentAgents.map(a => `"${a.name}"`).join(', ');
      setErrorMsg(t('providers.inUse', { agents: agentNames }));
      return;
    }

    const updatedProviders = config.providers.filter(p => p.name !== provName);
    postMessage({
      type: 'saveConfig',
      config: {
        ...config,
        providers: updatedProviders,
      },
    });
  };

  const showForm = isCreating || editingProvider !== null;

  return (
    <div className="tab-pane providers-tab">
      <div className="tab-pane__header">
        <h3>{t('providers.title')}</h3>
        {!showForm && (
          <button className="btn btn--primary btn--xs" onClick={startCreate} disabled={updating !== null}>
            {t('providers.add')}
          </button>
        )}
      </div>

      {errorMsg && <div className="validation-error"><WarningIcon size={13} /> {errorMsg}</div>}

      {showForm ? (
        <div className="glass-form">
          <h4>{isCreating ? t('providers.addTitle') : t('providers.editTitle', { name: editingProvider?.name })}</h4>
          <div className="glass-form__body">
          <div className="form-group">
            <label htmlFor="provider-type">{t('providers.type')}</label>
            <select
              id="provider-type"
              value={kind}
              onChange={(e) => changeKind(e.target.value as ProviderKind)}
              disabled={editingProvider !== null} // Changing an existing provider's type could break agents that reference it
            >
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(KIND_LABELS[k])}
                </option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label htmlFor="provider-name">{t('providers.name')}</label>
            <input
              id="provider-name"
              type="text"
              placeholder={t('providers.namePlaceholder')}
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={editingProvider !== null} // Don't allow changing name of existing to prevent cascading breakages
            />
          </div>
          {type === 'acp' ? (
            <>
              <div className="form-group">
                <label htmlFor="acp-preset">{t('providers.agent')}</label>
                <select
                  id="acp-preset"
                  value={presetId}
                  onChange={(e) => applyPreset(e.target.value)}
                >
                  <option value="custom">{t('providers.custom')}</option>
                  {/* The saved agent, while the registry is loading, unreachable or without it. */}
                  {presetId !== 'custom' && !selectedPreset && <option value={presetId}>{presetId}</option>}
                  {acpAgents.map((a) => (
                    <option key={a.id} value={a.id} disabled={a.dist === null}>
                      {a.name}
                      {a.dist === null ? ` ${t('providers.unavailable')}` : ''}
                    </option>
                  ))}
                </select>
                {acpRegistry && !acpRegistry.ok && (
                  <p className="form-error">{t('providers.registryDown', { error: acpRegistry.error })}</p>
                )}
              </div>
              {selectedPreset?.dist?.kind === 'binary' && (
                <div className="form-group">
                  {installed && (
                    <p style={{ fontSize: 'var(--text-sm)', margin: '0 0 6px' }}>
                      {t('providers.installed', { version: installed })}
                    </p>
                  )}
                  <button
                    type="button"
                    className="btn btn--secondary"
                    disabled={installing}
                    onClick={() => {
                      resetAcpInstall();
                      setInstalling(true);
                      postMessage({ type: 'installAcpAgent', agentId: presetId });
                    }}
                  >
                    {installing
                      ? t('providers.installing')
                      : !installed
                        ? t('providers.install')
                        : installed === (selectedPreset.version || 'latest')
                          ? t('providers.installAgain')
                          : t('providers.update', { version: selectedPreset.version })}
                  </button>
                  {acpInstall?.agentId === presetId && (
                    <pre className="install-log">{acpInstall.lines.join('\n')}</pre>
                  )}
                </div>
              )}
              <div className="form-group">
                <label htmlFor="provider-command">{t('providers.command')}</label>
                <input
                  id="provider-command"
                  type="text"
                  placeholder={selectedPreset?.dist?.kind === 'binary' ? t('providers.commandBinary') : 'npx'}
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label htmlFor="provider-args">{t('providers.args')}</label>
                <input
                  id="provider-args"
                  type="text"
                  placeholder="@agentclientprotocol/claude-agent-acp"
                  value={args}
                  onChange={(e) => setArgs(e.target.value)}
                />
                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--vscode-descriptionForeground)', lineHeight: '1.4', margin: '4px 0 0' }}>
                  {t('providers.argsHint')}
                </p>
                {formUpdate?.args && (
                  <button
                    type="button"
                    className="btn btn--secondary btn--xs"
                    style={{ marginTop: 6 }}
                    onClick={() => setArgs(formUpdate.args!.join(' '))}
                  >
                    {t('providers.update', { version: formUpdate.to })}
                  </button>
                )}
              </div>
            </>
          ) : type === 'claude-code' ? (
            <div className="form-group">
              <label htmlFor="provider-command">{t('providers.commandOptional')}</label>
              <input
                id="provider-command"
                type="text"
                placeholder="claude"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
              />
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--vscode-descriptionForeground)', lineHeight: '1.4', margin: '4px 0 0' }}>
                {t('providers.claudeHint')}
              </p>
            </div>
          ) : (
            <>
              <div className="form-group">
                <label htmlFor="provider-endpoint">{t('providers.endpoint')}</label>
                <input
                  id="provider-endpoint"
                  type="text"
                  placeholder={DEFAULT_URLS[kind] ?? t('providers.endpointPlaceholder')}
                  value={endpoint}
                  onChange={(e) => setEndpoint(e.target.value)}
                />
                {UNTRIED.includes(kind) && (
                  <p style={{ fontSize: 'var(--text-sm)', color: 'var(--vscode-descriptionForeground)', lineHeight: '1.4', margin: '4px 0 0' }}>
                    {t('providers.untriedHint', { name: t(KIND_LABELS[kind]) })}
                  </p>
                )}
              </div>
              <div className="form-group">
                <label htmlFor="provider-key">{t('providers.apiKey')}</label>
                <SecretInput
                  id="provider-key"
                  value={apiKey}
                  onChange={setApiKey}
                  hasSaved={!!editingProvider?.apiKey}
                  remove={removeApiKey}
                  onRemoveChange={setRemoveApiKey}
                  placeholder={t('providers.apiKeyPlaceholder')}
                />
              </div>
            </>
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
          {config.providers.length === 0 ? (
            <p className="empty-message">{t('providers.empty')}</p>
          ) : (
            config.providers.map((prov) => {
              const update = acpUpdateOf(prov, acpAgents);
              return (
              <div key={prov.name} className="settings-card">
                <div className="settings-card__body">
                  <div className="settings-card__title">{prov.name}</div>
                  <div className="settings-card__subtitle">
                    {prov.type === 'acp'
                      ? `${t('providers.typeAcp')} — ${prov.command ?? ''} ${(prov.args ?? []).join(' ')}`.trim()
                      : prov.type === 'claude-code'
                        ? `${t('providers.typeClaude')}${prov.command ? ` — ${prov.command}` : ''}`
                        : kindOf(prov) === 'openai'
                          ? prov.endpoint
                          : `${t(KIND_LABELS[kindOf(prov)])} — ${prov.endpoint}`}
                  </div>
                  {prov.apiKey && <div className="settings-card__badge">{t('providers.keySet')}</div>}
                  {update && (
                    <div className="settings-card__update">
                      <span>{t('providers.outdated', { from: update.from, to: update.to })}</span>
                      <button
                        className="btn btn--primary btn--xs"
                        disabled={updating !== null}
                        onClick={() => updateAgent(prov.name, update)}
                      >
                        {updating?.provider === prov.name
                          ? t('providers.installing')
                          : t('providers.update', { version: update.to })}
                      </button>
                    </div>
                  )}
                </div>
                <div className="settings-card__actions">
                  <button
                    className="icon-btn"
                    onClick={() => startEdit(prov)}
                    disabled={updating !== null}
                    title={t('providers.edit')}
                    aria-label={t('providers.edit')}
                  >
                    <EditIcon size={13} />
                  </button>
                  <button
                    className="icon-btn icon-btn--danger"
                    onClick={() => deleteProvider(prov.name)}
                    disabled={updating !== null}
                    title={t('providers.delete')}
                    aria-label={t('providers.delete')}
                  >
                    <DeleteIcon size={13} />
                  </button>
                </div>
              </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
