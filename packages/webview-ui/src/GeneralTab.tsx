import type { CaretakerConfig } from 'caretaker-types';
import { useTranslation } from 'react-i18next';
import { chosenLanguage, LANGUAGES, setLanguage } from './i18n/index.js';

export interface GeneralTabProps {
  config: CaretakerConfig;
  onSave: (config: CaretakerConfig) => void;
}

/** The language of the GUI. Saved and applied as soon as it is picked. */
export function GeneralTab({ config, onSave }: GeneralTabProps) {
  const { t } = useTranslation();

  const pick = (id: string) => {
    const { language: _previous, ...rest } = config;
    onSave(id ? { ...rest, language: id } : rest);
    setLanguage(id || undefined);
  };

  return (
    <div className="glass-form">
      <h4>{t('general.title')}</h4>
      <div className="glass-form__body">
        <div className="form-group">
          <label htmlFor="general-language">{t('general.language')}</label>
          <select id="general-language" value={chosenLanguage(config.language) ?? ''} onChange={(e) => pick(e.target.value)}>
            <option value="">{t('general.automatic')}</option>
            {LANGUAGES.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <small>{t('general.languageHint')}</small>
        </div>
      </div>
    </div>
  );
}
