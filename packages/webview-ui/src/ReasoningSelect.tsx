// How much the model reasons, next to the message box. A level chosen before and
// not offered by the model in use counts as automatic, and says so.

import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { ReasoningLevel } from './bridge.js';
import { ThinkingIcon } from './icons.js';

export interface ReasoningChoice {
  levels: ReasoningLevel[];
  current: string;
  chosen: string;
  set: (value: string) => void;
}

// `on` and `off` are of the models that only switch it.
const nameIn = (levels: ReasoningLevel[], t: TFunction) => (value: string) =>
  value === 'on' || value === 'off' ? t(`reasoning.${value}`) : levels.find((l) => l.value === value)?.name;

/** An agent's default: only where the levels are known, or one is saved already,
 *  so that it can be seen and taken away. */
export function ReasoningDefault({ levels, current, known, reading, chosen, set }: ReasoningChoice & { known: boolean; reading: boolean }) {
  const { t } = useTranslation();
  if (reading && !chosen) return <small>{t('agents.reasoningReading')}</small>;
  if (levels.length === 0 && !chosen) return null;
  const nameOf = nameIn(levels, t);
  const offered = levels.some((l) => l.value === chosen);
  const own = nameOf(current);
  return (
    <div className="form-group">
      <label htmlFor="agent-reasoning">{t('agents.reasoning')}</label>
      <select id="agent-reasoning" value={chosen} onChange={(e) => set(e.target.value)}>
        <option value="">{own ? t('reasoning.automaticIs', { level: own }) : t('reasoning.automatic')}</option>
        {chosen && !offered && <option value={chosen}>{nameOf(chosen) ?? chosen}</option>}
        {levels.map((l) => (
          <option key={l.value} value={l.value} title={l.description}>
            {nameOf(l.value)}
          </option>
        ))}
      </select>
      <small>
        {known && chosen && !offered
          ? t('agents.reasoningUnavailable', { level: nameOf(chosen) ?? chosen })
          : t('agents.reasoningHint')}
      </small>
    </div>
  );
}

export function ReasoningSelect({ levels, current, chosen, set }: ReasoningChoice) {
  const { t } = useTranslation();
  const nameOf = nameIn(levels, t);
  const offered = levels.some((l) => l.value === chosen);
  // The one in use is the model's own only while nothing is chosen.
  const own = chosen === '' ? nameOf(current) : undefined;
  return (
    <label className="composer__reasoning" title={t('reasoning.selectorHint')}>
      <ThinkingIcon size={15} />
      <select
        aria-label={t('reasoning.label')}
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
