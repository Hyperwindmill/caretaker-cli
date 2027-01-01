// When conversations are compacted: in the general settings, and for one agent.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CompactionSetting } from 'caretaker-types';
import type { HostToView, ViewToHost } from './bridge.js';
import { DEFAULT_COMPACTION, DEFAULT_TOKENS, limitsOf, settingFrom, typedFrom } from './compaction_state.js';
import { dateLocale } from './i18n/index.js';
import { WarningIcon } from './icons.js';

interface CompactionFieldProps {
  id: string;
  label: string;
  /** Undefined: the general setting, offered only when `general` is there. */
  value: CompactionSetting | undefined;
  general?: CompactionSetting;
  /** Called with what makes sense only. */
  onChange: (value: CompactionSetting | undefined) => void;
  hint: string;
  warning?: string | null;
}

export function CompactionField({ id, label, value, general, onChange, hint, warning }: CompactionFieldProps) {
  const { t } = useTranslation();
  const mode = value?.mode ?? 'general';
  const [typed, setTyped] = useState(value ? typedFrom(value) : '');
  useEffect(() => setTyped(value ? typedFrom(value) : ''), [value?.mode, value && 'value' in value ? value.value : 0]);

  const pick = (next: string) => {
    if (next === 'percent') onChange(DEFAULT_COMPACTION);
    else if (next === 'tokens') onChange({ mode: 'tokens', value: DEFAULT_TOKENS });
    else onChange(next === 'off' ? { mode: 'off' } : undefined);
  };
  const named = (s: CompactionSetting) =>
    s.mode === 'percent'
      ? t('compaction.generalPercent', { value: s.value })
      : s.mode === 'tokens'
        ? t('compaction.generalTokens', { value: (s.value / 1_000).toLocaleString(dateLocale()) })
        : t('compaction.generalOff');
  const unit = value?.mode === 'percent' || value?.mode === 'tokens' ? value.mode : null;
  const wrong = unit !== null && settingFrom(unit, typed) === null;
  const commit = (text: string) => {
    const next = unit && settingFrom(unit, text);
    if (next && value && typedFrom(next) !== typedFrom(value)) onChange(next);
  };

  return (
    <div className="form-group">
      <label htmlFor={id}>{label}</label>
      <div className="compaction-field">
        <select id={id} value={mode} onChange={(e) => pick(e.target.value)}>
          {general && <option value="general">{named(general)}</option>}
          <option value="percent">{t('compaction.modePercent')}</option>
          <option value="tokens">{t('compaction.modeTokens')}</option>
          <option value="off">{t('compaction.modeOff')}</option>
        </select>
        {value && unit && (
          <label className="compaction-field__number">
            <input
              type="number"
              {...limitsOf(unit)}
              value={typed}
              aria-label={t(unit === 'percent' ? 'compaction.percentLabel' : 'compaction.tokensLabel')}
              aria-invalid={wrong}
              onChange={(e) => {
                setTyped(e.target.value);
                // The general one is saved at once: not at every digit.
                if (general) commit(e.target.value);
              }}
              onBlur={() => (wrong ? setTyped(typedFrom(value)) : commit(typed))}
            />
            {t(unit === 'percent' ? 'compaction.percentUnit' : 'compaction.tokensUnit')}
          </label>
        )}
      </div>
      {wrong && unit && <small>{t('compaction.limits', limitsOf(unit))}</small>}
      <small>{hint}</small>
      {warning && (
        <small className="compaction-warning">
          <WarningIcon size={13} />
          <span>{warning}</span>
        </small>
      )}
    </div>
  );
}

/** The context window of each native agent's model; empty until it is known. */
export function useWindows(postMessage: (msg: ViewToHost) => void, agents: unknown): Record<string, number | null> {
  const [windows, setWindows] = useState<Record<string, number | null>>({});
  useEffect(() => {
    function handle(event: MessageEvent<unknown>): void {
      const msg = event.data as HostToView;
      if (msg && typeof msg === 'object' && msg.type === 'windowsFetched') setWindows(msg.windows);
    }
    window.addEventListener('message', handle);
    return () => window.removeEventListener('message', handle);
  }, []);
  useEffect(() => postMessage({ type: 'fetchWindows' }), [agents, postMessage]);
  return windows;
}
