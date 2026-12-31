import type { PronunciationEntry } from 'caretaker-types';
import { Trans, useTranslation } from 'react-i18next';
import { TAGS } from './i18n/tags.js';

export interface PronunciationTableProps {
  /** Synthesis language code the dictionary belongs to; null when unknown. */
  code: string | null;
  entries: PronunciationEntry[];
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  onChange: (entries: PronunciationEntry[]) => void;
  onRestoreDefaults: () => void;
  /** Speak `text` with the form's current (unsaved) settings. */
  onListen: (text: string) => void;
  listening: boolean;
  listenError: string | null;
}

/** Per-language respelling table ("stage" → "steidj"). Edits the form state
 *  only; the parent saves it with the rest of the voice config. */
export function PronunciationTable({
  code,
  entries,
  enabled,
  onEnabledChange,
  onChange,
  onRestoreDefaults,
  onListen,
  listening,
  listenError,
}: PronunciationTableProps) {
  const { t } = useTranslation();
  const update = (i: number, patch: Partial<PronunciationEntry>) =>
    onChange(entries.map((e, j) => (j === i ? { ...e, ...patch } : e)));

  return (
    <div className="form-group">
      <div className="form-group--checkbox">
        <label htmlFor="voice-pron-enabled">
          <input
            id="voice-pron-enabled"
            type="checkbox"
            checked={enabled}
            onChange={(e) => onEnabledChange(e.target.checked)}
          />
          {t('voice.pron.title')}
        </label>
      </div>
      {code === null ? (
        <small>{t('voice.pron.setLanguage')}</small>
      ) : (
        <>
          <small>
            <Trans t={t} i18nKey="voice.pron.hint" values={{ code }} components={TAGS} />
          </small>
          {entries.map((e, i) => (
            <div key={i} className="voice-backend-status">
              <input
                type="text"
                aria-label={t('voice.pron.term')}
                placeholder={t('voice.pron.termPlaceholder')}
                value={e.term}
                onChange={(ev) => update(i, { term: ev.target.value })}
              />
              <input
                type="text"
                aria-label={t('voice.pron.say')}
                placeholder={t('voice.pron.sayPlaceholder')}
                value={e.say}
                onChange={(ev) => update(i, { say: ev.target.value })}
              />
              <button
                type="button"
                className="btn btn--secondary"
                disabled={listening || !e.term.trim()}
                onClick={() => onListen(e.term.trim())}
              >
                {t('voice.listen')}
              </button>
              <button type="button" className="btn btn--secondary" onClick={() => onChange(entries.filter((_, j) => j !== i))}>
                {t('common.remove')}
              </button>
            </div>
          ))}
          <div className="voice-backend-status">
            <button type="button" className="btn btn--secondary" onClick={() => onChange([...entries, { term: '', say: '' }])}>
              {t('voice.pron.add')}
            </button>
            <button type="button" className="btn btn--secondary" onClick={onRestoreDefaults}>
              {t('voice.pron.restore')}
            </button>
          </div>
        </>
      )}
      {listenError && <small className="form-error">{t('voice.listenFailed', { error: listenError })}</small>}
    </div>
  );
}
