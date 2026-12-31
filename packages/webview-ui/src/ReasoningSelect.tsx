// How much the model reasons, next to the message box. A level chosen before and
// not offered by the model in use counts as automatic, and says so.

import { useTranslation } from 'react-i18next';
import type { ReasoningLevel } from './bridge.js';

export interface ReasoningChoice {
  levels: ReasoningLevel[];
  current: string;
  chosen: string;
  set: (value: string) => void;
}

export function ReasoningSelect({ levels, current, chosen, set }: ReasoningChoice) {
  const { t } = useTranslation();
  // Of the models that only switch it on and off.
  const nameOf = (value: string) =>
    value === 'on' || value === 'off' ? t(`reasoning.${value}`) : levels.find((l) => l.value === value)?.name;
  const offered = levels.some((l) => l.value === chosen);
  // The one in use is the model's own only while nothing is chosen.
  const own = chosen === '' ? nameOf(current) : undefined;
  return (
    <label className="composer__reasoning" title={t('reasoning.selectorHint')}>
      {t('reasoning.label')}
      <select
        className="composer__voice-mode"
        value={offered ? chosen : ''}
        onChange={(e) => set(e.target.value)}
        title={levels.find((l) => l.value === chosen)?.description}
      >
        <option value="">{own ? t('reasoning.automaticIs', { level: own }) : t('reasoning.automatic')}</option>
        {levels.map((l) => (
          <option key={l.value} value={l.value} title={l.description}>
            {nameOf(l.value)}
          </option>
        ))}
      </select>
      {chosen && !offered && <span className="composer__reasoning-note">{t('reasoning.unavailable', { level: nameOf(chosen) ?? chosen })}</span>}
    </label>
  );
}
