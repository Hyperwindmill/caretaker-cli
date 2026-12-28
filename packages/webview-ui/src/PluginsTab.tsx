import { useState, useEffect } from 'react';
import type { PluginsFile, PluginSource, PluginRecord } from 'caretaker-types';
import type { ViewToHost, RefreshOutcome } from './bridge.js';
import FolderPicker from './FolderPicker.js';
import { WarningIcon, CloseIcon, GitIcon, FolderIcon, EditIcon, DeleteIcon } from './icons.js';
import { extensionsView } from './plugin_extensions.js';
import { secretForSave } from './secret_field.js';
import { SecretInput } from './SecretInput.js';

interface PluginsTabProps {
  /** Extensions show up only where the web server serves the UI. */
  showExtensions: boolean;
  pluginsFile: PluginsFile;
  refreshingSourceId: string | null;
  refreshOutcome: RefreshOutcome | null;
  setRefreshOutcome: (out: RefreshOutcome | null) => void;
  postMessage: (msg: ViewToHost) => void;
}

export function PluginsTab({
  showExtensions,
  pluginsFile,
  refreshingSourceId,
  refreshOutcome,
  setRefreshOutcome,
  postMessage,
}: PluginsTabProps) {
  const [editingSource, setEditingSource] = useState<PluginSource | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  // Form states
  const [kind, setKind] = useState<'git' | 'path'>('git');
  const [url, setUrl] = useState('');
  const [ref, setRef] = useState('');
  const [authToken, setAuthToken] = useState('');
  const [removeToken, setRemoveToken] = useState(false);
  const [refreshOnStart, setRefreshOnStart] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Clear outcome on unmount
  useEffect(() => {
    return () => {
      setRefreshOutcome(null);
    };
  }, []);

  const startCreate = () => {
    setIsCreating(true);
    setEditingSource(null);
    setKind('git');
    setUrl('');
    setRef('');
    setAuthToken('');
    setRemoveToken(false);
    setRefreshOnStart(true);
    setErrorMsg(null);
  };

  const startEdit = (source: PluginSource) => {
    setEditingSource(source);
    setIsCreating(false);
    setKind(source.kind);
    setUrl(source.url);
    setRef(source.ref || '');
    // Never pre-fill: the stored token is encrypted, and echoing it back on
    // save used to encrypt it again. Empty = keep (see secretForSave).
    setAuthToken('');
    setRemoveToken(false);
    setRefreshOnStart(source.refreshOnStart || false);
    setErrorMsg(null);
  };

  const cancelForm = () => {
    setIsCreating(false);
    setEditingSource(null);
    setErrorMsg(null);
  };

  const validateAndSave = () => {
    const trimmedUrl = url.trim();
    const trimmedRef = ref.trim();
    const trimmedAuth = authToken.trim();

    if (!trimmedUrl) {
      setErrorMsg('Repository URL or Local Path is required.');
      return;
    }

    if (kind === 'git') {
      // Basic git URL check
      if (!trimmedUrl.startsWith('http://') && !trimmedUrl.startsWith('https://') && !trimmedUrl.startsWith('git@')) {
        setErrorMsg('URL must be a valid Git remote endpoint (HTTPS/SSH).');
        return;
      }
    } else {
      // Local path check
      if (!trimmedUrl.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(trimmedUrl)) {
        setErrorMsg('Filesystem path must be an absolute path.');
        return;
      }
    }

    const duplicate = pluginsFile.sources.find(s => s.url.toLowerCase() === trimmedUrl.toLowerCase());
    if (isCreating && duplicate) {
      setErrorMsg('This plugin source is already registered.');
      return;
    }
    if (editingSource && editingSource.url !== trimmedUrl && duplicate) {
      setErrorMsg('This plugin source is already registered.');
      return;
    }

    const payload = {
      id: editingSource ? editingSource.id : '',
      kind,
      url: trimmedUrl,
      ref: trimmedRef || null,
      authToken: secretForSave(editingSource !== null, trimmedAuth, removeToken),
      refreshOnStart,
    };

    postMessage({
      type: 'savePluginSource',
      source: payload,
    });

    setIsCreating(false);
    setEditingSource(null);
    setErrorMsg(null);
  };

  const deleteSource = (sourceId: string) => {
    postMessage({
      type: 'deletePluginSource',
      sourceId,
    });
  };

  const refreshSource = (sourceId: string) => {
    setRefreshOutcome(null);
    postMessage({
      type: 'refreshPluginSource',
      sourceId,
    });
  };

  const showForm = isCreating || editingSource !== null;

  return (
    <div className="tab-pane plugins-tab">
      <div className="tab-pane__header">
        <h3>Plugins</h3>
        {!showForm && (
          <button className="btn btn--primary btn--xs" onClick={startCreate}>
            + Register Source
          </button>
        )}
      </div>

      {errorMsg && <div className="validation-error"><WarningIcon size={13} /> {errorMsg}</div>}

      {refreshOutcome && (
        <div className={`sync-banner ${refreshOutcome.error ? 'sync-banner--error' : 'sync-banner--success'}`}>
          <div className="sync-banner__title">
            {refreshOutcome.error ? 'Sync Failed' : 'Sync Succeeded'}
            <button className="sync-banner__close" onClick={() => setRefreshOutcome(null)} aria-label="Dismiss"><CloseIcon size={13} /></button>
          </div>
          <div className="sync-banner__body">
            {refreshOutcome.error ? (
              <span className="error-text">{refreshOutcome.error}</span>
            ) : (
              <span>
                Found {refreshOutcome.pluginsFound} plugins.{' '}
                {refreshOutcome.sha && <span className="sha-text">SHA: {refreshOutcome.sha.substring(0, 8)}</span>}
              </span>
            )}
          </div>
        </div>
      )}

      {showForm ? (
        <div className="glass-form">
          <h4>{isCreating ? 'Register Plugin Source' : 'Edit Plugin Source'}</h4>
          
          <div className="glass-form__body">
          <div className="form-group">
            <label>Source Type</label>
            <div className="radio-group">
              <label className="radio-label">
                <input
                  type="radio"
                  name="source-kind"
                  checked={kind === 'git'}
                  onChange={() => setKind('git')}
                />
                <span>Git Remote</span>
              </label>
              <label className="radio-label">
                <input
                  type="radio"
                  name="source-kind"
                  checked={kind === 'path'}
                  onChange={() => setKind('path')}
                />
                <span>Local Path</span>
              </label>
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="source-url">
              {kind === 'git' ? 'Git Repository URL' : 'Absolute Filesystem Path'}
            </label>
            {kind === 'git' ? (
              <input
                id="source-url"
                type="text"
                placeholder="https://github.com/org/repo.git"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            ) : (
              <FolderPicker
                id="source-url"
                placeholder="/absolute/path/to/plugins"
                value={url}
                onChange={setUrl}
              />
            )}
          </div>

          {kind === 'git' && (
            <>
              <div className="form-group">
                <label htmlFor="source-ref">Branch / Ref (Optional)</label>
                <input
                  id="source-ref"
                  type="text"
                  placeholder="e.g. main, v1.0.0"
                  value={ref}
                  onChange={(e) => setRef(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label htmlFor="source-token">Auth Token (Optional - encrypted)</label>
                <SecretInput
                  id="source-token"
                  value={authToken}
                  onChange={setAuthToken}
                  hasSaved={!!editingSource?.authToken}
                  remove={removeToken}
                  onRemoveChange={setRemoveToken}
                  placeholder="Credentials for private repositories"
                />
              </div>
            </>
          )}

          <div className="form-group form-group--checkbox">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={refreshOnStart}
                onChange={(e) => setRefreshOnStart(e.target.checked)}
              />
              <span>Automatically refresh on startup</span>
            </label>
          </div>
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
          {pluginsFile.sources.length === 0 ? (
            <p className="empty-message">No plugin sources configured. Register a Git repository or local folder.</p>
          ) : (
            pluginsFile.sources.map((source) => {
              const discovered = pluginsFile.plugins.filter(p => p.sourceId === source.id);
              const isRefreshing = refreshingSourceId === source.id;

              return (
                <div key={source.id} className="settings-card settings-card--plugin">
                  <div className="settings-card__body">
                    <div className="settings-card__title">
                      {source.kind === 'git' ? <GitIcon size={13} /> : <FolderIcon size={13} />}
                      {source.kind === 'git' ? ' Git Source' : ' Local Source'}
                      {isRefreshing && <span className="settings-card__badge-managed">Syncing...</span>}
                    </div>
                    <div className="settings-card__subtitle text-ellipsis" title={source.url}>
                      {source.url}
                    </div>
                    {source.kind === 'git' && source.ref && (
                      <div className="settings-card__metadata">Ref: {source.ref}</div>
                    )}

                    {discovered.length > 0 ? (
                      <div className="discovered-plugins">
                        <div className="discovered-plugins__title">Discovered Plugins:</div>
                        <ul className="discovered-plugins__list">
                          {discovered.map(p => (
                            <li key={p.id}>
                              <div className="discovered-plugin-item" title={p.description || ''}>
                                <span className="plugin-name">{p.name}</span>
                                {p.manifestKind && <span className="plugin-manifest-badge">{p.manifestKind}</span>}
                              </div>
                              {showExtensions && p.extensions && (
                                <PluginExtensionsRow
                                  plugin={p}
                                  onChange={(approved) =>
                                    postMessage({ type: 'setPluginExtensions', pluginId: p.id, approved })
                                  }
                                />
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <div className="discovered-plugins discovered-plugins--empty">
                        No plugins synced. Click Sync below.
                      </div>
                    )}

                    {source.lastFetchedAt && (
                      <div className="settings-card__footer">
                        Last Synced: {new Date(source.lastFetchedAt).toLocaleTimeString()}
                      </div>
                    )}
                  </div>

                  <div className="settings-card__actions-bottom">
                    <button
                      className="btn btn--secondary btn--xs"
                      disabled={isRefreshing}
                      onClick={() => refreshSource(source.id)}
                    >
                      {isRefreshing ? 'Syncing...' : 'Sync Now'}
                    </button>
                    <div className="actions-right">
                      <button
                        className="icon-btn"
                        disabled={isRefreshing}
                        onClick={() => startEdit(source)}
                        title="Edit source"
                        aria-label="Edit source"
                      >
                        <EditIcon size={13} />
                      </button>
                      <button
                        className="icon-btn icon-btn--danger"
                        disabled={isRefreshing}
                        onClick={() => deleteSource(source.id)}
                        title="Delete source"
                        aria-label="Delete source"
                      >
                        <DeleteIcon size={13} />
                      </button>
                    </div>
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

function PluginExtensionsRow({
  plugin,
  onChange,
}: {
  plugin: PluginRecord;
  onChange: (approved: string[] | null) => void;
}) {
  const [isAsking, setIsAsking] = useState(false);
  const view = extensionsView(plugin);
  if (!view) return null;
  const approve = () => {
    setIsAsking(false);
    onChange(view.permissions);
  };
  return (
    <div className="plugin-extensions">
      {view.canToggle && (
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={view.isOn}
            onChange={(e) => {
              if (!e.target.checked) onChange(null);
              else if (view.can.length === 0) approve();
              else setIsAsking(true);
            }}
          />
          <span>Show in the caretaker UI: {view.adds.join(', ')}</span>
        </label>
      )}
      {isAsking && !view.isOn ? (
        <div className="plugin-extensions__confirm" role="group" aria-label={`Turn on ${plugin.name}`}>
          Turn it on? It will be able to:
          <ul>
            {view.can.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
          <button type="button" className="btn btn--primary btn--xs" onClick={approve}>
            Turn on
          </button>
          <button type="button" className="btn btn--secondary btn--xs" onClick={() => setIsAsking(false)}>
            Cancel
          </button>
        </div>
      ) : (
        view.canToggle && <div>It can: {view.can.join('. ') || 'see nothing of your work'}</div>
      )}
      {view.notes.map((note) => (
        <div key={note} className="plugin-extensions__warning">{note}</div>
      ))}
    </div>
  );
}
