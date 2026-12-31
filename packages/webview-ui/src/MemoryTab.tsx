import { useEffect, useRef, useState } from 'react';
import type { AgentConfig, CaretakerConfig } from 'caretaker-types';
import { buildMemoryConfig, memorySignature } from './memory_tab_utils.js';
import { useTranslation } from 'react-i18next';

export interface MemoryTabProps {
  config: CaretakerConfig;
  agents: AgentConfig[];
  onSave: (config: CaretakerConfig) => void;
}

/** Settings form for the memory subsystem (step 1: the session-digest sweep).
 *  Web GUI / desktop only — the sweep runs in the web server's scheduler, and
 *  the tab is gated like Services/Voice in SettingsPanel. */
export function MemoryTab({ config, agents, onSave }: MemoryTabProps) {
  const { t } = useTranslation();
  const current = config.memory;
  const [enabled, setEnabled] = useState(!!current);
  const [agentId, setAgentId] = useState(current?.agentId ?? '');
  const [sweepMinutes, setSweepMinutes] = useState(
    current?.sweepMinutes === undefined ? '' : String(current.sweepMinutes)
  );
  const [minNewMessages, setMinNewMessages] = useState(
    current?.minNewMessages === undefined ? '' : String(current.minNewMessages)
  );
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  /** Signature of the payload the last Save submitted, awaiting confirmation. */
  const pendingSave = useRef<string | null>(null);

  useEffect(() => {
    if (saveState !== 'saving' || pendingSave.current === null) return;
    if (memorySignature(config.memory as Record<string, unknown> | undefined) !== pendingSave.current)
      return;
    setSaveState('saved');
  }, [config.memory, saveState]);

  // Separate effect on purpose (VoiceTab precedent): scheduling the reset in
  // the effect above would cancel the timer the moment saveState flips.
  useEffect(() => {
    if (saveState !== 'saved') return;
    const t = setTimeout(() => setSaveState('idle'), 2000);
    return () => clearTimeout(t);
  }, [saveState]);

  const selectedAgent = agents.find((a) => a.id === agentId);
  const missingAgent = enabled && !selectedAgent;

  const save = () => {
    const memory = buildMemoryConfig({ enabled, agentId, sweepMinutes, minNewMessages });
    pendingSave.current = memorySignature(memory as unknown as Record<string, unknown> | undefined);
    setSaveState('saving');
    const next: CaretakerConfig = { ...config };
    if (memory) next.memory = memory;
    else delete next.memory;
    onSave(next);
  };

  return (
    <div className="glass-form">
      <h4>{t('memory.title')}</h4>
      <div className="glass-form__body">
        <div className="form-group form-group--checkbox">
          <label htmlFor="memory-enabled">
            <input
              id="memory-enabled"
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            {t('memory.enable')}
          </label>
          <small>
            {t('memory.enableHint')}
          </small>
        </div>

        {enabled && (
          <>
            <div className="form-group">
              <label htmlFor="memory-agent">{t('memory.agent')}</label>
              <select id="memory-agent" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                <option value="">{t('settings.selectAgent')}</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {a.model}
                  </option>
                ))}
              </select>
              <small>
                {t('memory.agentHint')}
              </small>
              {missingAgent && agentId && (
                <small className="form-error">{t('settings.agentGone')}</small>
              )}
            </div>

            <div className="form-group">
              <label htmlFor="memory-sweep-minutes">{t('memory.sweep')}</label>
              <input
                id="memory-sweep-minutes"
                type="number"
                min={1}
                placeholder="5"
                value={sweepMinutes}
                onChange={(e) => setSweepMinutes(e.target.value)}
              />
            </div>

            <div className="form-group">
              <label htmlFor="memory-min-new">{t('memory.minNew')}</label>
              <input
                id="memory-min-new"
                type="number"
                min={1}
                placeholder="4"
                value={minNewMessages}
                onChange={(e) => setMinNewMessages(e.target.value)}
              />
              <small>
                {t('memory.minNewHint')}
              </small>
            </div>
          </>
        )}
      </div>

      <div className="form-actions">
        <button type="button" className="btn btn--primary" onClick={save} disabled={enabled && !agentId}>
          {t('common.save')}
        </button>
        <span role="status" aria-live="polite" className="form-save-state">
          {saveState === 'saving' ? t('common.saving') : saveState === 'saved' ? t('common.saved') : ''}
        </span>
      </div>
    </div>
  );
}
