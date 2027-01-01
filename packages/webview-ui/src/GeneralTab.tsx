import { useState } from 'react';
import type { CaretakerConfig } from 'caretaker-types';
import { useTranslation } from 'react-i18next';
import { askNoticePermission, noticePermission } from './chat_notices.js';
import { chosenLanguage, LANGUAGES, setLanguage } from './i18n/index.js';

export interface GeneralTabProps {
  config: CaretakerConfig;
  /** False where nothing sends them (VSCode). */
  showNotifications: boolean;
  onSave: (config: CaretakerConfig) => void;
}

/** Everything here is saved and applied as soon as it is picked. */
export function GeneralTab({ config, showNotifications, onSave }: GeneralTabProps) {
  const { t } = useTranslation();

  const pick = (id: string) => {
    const { language: _previous, ...rest } = config;
    onSave(id ? { ...rest, language: id } : rest);
    setLanguage(id || undefined);
  };

  // Its own copy: the saved one comes back a moment after the click.
  const [notifications, setNotifications] = useState(config.notifications ?? false);
  const [permission, setPermission] = useState(noticePermission);
  const ask = () => void askNoticePermission().then(setPermission);
  const toggle = (on: boolean) => {
    setNotifications(on);
    onSave({ ...config, notifications: on });
    if (on) ask();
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
        {showNotifications && (
          <div className="form-group form-group--checkbox">
            <label htmlFor="general-notifications">
              <input
                id="general-notifications"
                type="checkbox"
                checked={notifications}
                onChange={(e) => toggle(e.target.checked)}
              />
              {t('general.notifications')}
            </label>
            <small>{t('general.notificationsHint')}</small>
            {notifications && permission === 'unavailable' && <small>{t('general.notificationsUnavailable')}</small>}
            {notifications && permission === 'denied' && <small>{t('general.notificationsDenied')}</small>}
            {notifications && permission === 'default' && (
              <button type="button" className="btn btn--secondary" onClick={ask}>
                {t('general.notificationsAllow')}
              </button>
            )}
          </div>
        )}
        {showNotifications && (
          <div className="form-group">
            <label htmlFor="general-chat-cycles">{t('general.chatCycles')}</label>
            <input
              id="general-chat-cycles"
              type="number"
              min={1}
              placeholder="2"
              defaultValue={config.coordinator?.maxCycles ?? ''}
              onBlur={(e) => {
                const n = Math.floor(Number(e.target.value));
                const { coordinator, ...rest } = config;
                if ((n >= 1 ? n : undefined) !== coordinator?.maxCycles) onSave(n >= 1 ? { ...rest, coordinator: { maxCycles: n } } : rest);
              }}
            />
            <small>{t('general.chatCyclesHint')}</small>
          </div>
        )}
      </div>
    </div>
  );
}
