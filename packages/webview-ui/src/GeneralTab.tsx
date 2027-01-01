import { useEffect, useState } from 'react';
import type { AgentConfig, CaretakerConfig } from 'caretaker-types';
import type { ViewToHost } from './bridge.js';
import { CompactionField, useWindows } from './CompactionField.js';
import { DEFAULT_COMPACTION, deadAgents } from './compaction_state.js';
import { useTranslation } from 'react-i18next';
import { askNoticePermission, noticePermission } from './chat_notices.js';
import { disablePush, enablePush, pushOn, pushReady, pushSupport, testPush } from './push.js';
import { canChooseTheme, chosenTheme, setTheme } from './theme.js';
import { chosenLanguage, LANGUAGES, setLanguage } from './i18n/index.js';

export interface GeneralTabProps {
  config: CaretakerConfig;
  agents: AgentConfig[];
  postMessage: (msg: ViewToHost) => void;
  /** False where nothing sends them (VSCode). */
  showNotifications: boolean;
  onSave: (config: CaretakerConfig) => void;
}

/** Everything here is saved and applied as soon as it is picked, but for the old
 *  conversations: the choice acts at once, so it wants a click of its own. */
export function GeneralTab({ config, agents, postMessage, showNotifications, onSave }: GeneralTabProps) {
  const { t } = useTranslation();

  const dead = deadAgents(config, agents, useWindows(postMessage, agents)).map((a) => a.name);

  const pick = (id: string) => {
    const { language: _previous, ...rest } = config;
    onSave(id ? { ...rest, language: id } : rest);
    setLanguage(id || undefined);
  };

  const pickTheme = (value: string) => {
    const { theme: _previous, ...rest } = config;
    const theme = chosenTheme(value);
    onSave(theme ? { ...rest, theme } : rest);
    setTheme(theme);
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
        {canChooseTheme && (
          <div className="form-group">
            <label htmlFor="general-theme">{t('general.theme')}</label>
            <select id="general-theme" value={chosenTheme(config.theme) ?? ''} onChange={(e) => pickTheme(e.target.value)}>
              <option value="">{t('general.themeAutomatic')}</option>
              <option value="light">{t('general.themeLight')}</option>
              <option value="dark">{t('general.themeDark')}</option>
            </select>
            <small>{t('general.themeHint')}</small>
          </div>
        )}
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
            {notifications && permission === 'unavailable' && (
              <small>{t(pushSupport() === 'install' ? 'general.notificationsInstall' : 'general.notificationsUnavailable')}</small>
            )}
            {notifications && permission === 'denied' && <small>{t('general.notificationsDenied')}</small>}
            {notifications && permission === 'default' && (
              <button type="button" className="btn btn--secondary" onClick={ask}>
                {t('general.notificationsAllow')}
              </button>
            )}
          </div>
        )}
        {showNotifications && notifications && permission !== 'denied' && pushSupport() === 'yes' && (
          <PushField onAsked={() => setPermission(noticePermission())} />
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
        <CompactionField
          id="general-compaction"
          label={t('compaction.settingTitle')}
          value={config.compaction ?? DEFAULT_COMPACTION}
          onChange={(compaction) => onSave({ ...config, compaction })}
          hint={t('compaction.settingHint')}
          warning={dead.length > 0 ? t('compaction.deadAgents', { agents: dead.join(', '), count: dead.length }) : null}
        />
        {showNotifications && (
          <Retention saved={config.chatRetention} onSave={({ chatRetention }) => onSave({ ...config, chatRetention })} />
        )}
      </div>
    </div>
  );
}

/** Of this device, not of caretaker.json: each one subscribes by itself. */
function PushField({ onAsked }: { onAsked: () => void }) {
  const { t } = useTranslation();
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(true);
  const [told, setTold] = useState<{ error: string } | 'sent' | null>(null);
  useEffect(() => {
    void pushReady.then(() => {
      setOn(pushOn());
      setBusy(false);
    });
  }, []);

  const act = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setTold(null);
    try {
      await action();
    } catch (err) {
      setTold({ error: err instanceof Error ? err.message : String(err) });
    }
    setOn(pushOn());
    setBusy(false);
  };
  const toggle = (wanted: boolean) =>
    act(async () => {
      if (!wanted) return disablePush();
      const permission = await askNoticePermission();
      onAsked();
      if (permission === 'granted') await enablePush();
    });

  return (
    <div className="form-group form-group--checkbox">
      <label htmlFor="general-push">
        <input id="general-push" type="checkbox" checked={on} disabled={busy} onChange={(e) => void toggle(e.target.checked)} />
        {t('general.push')}
      </label>
      <small>{t('general.pushHint')}</small>
      {on && (
        <button type="button" className="btn btn--secondary" disabled={busy} onClick={() => void act(() => testPush().then(() => setTold('sent')))}>
          {t('general.pushTest')}
        </button>
      )}
      {told && (
        <small role="status" className={told === 'sent' ? undefined : 'general__warning'}>
          {told === 'sent' ? t('general.pushSent') : t('general.pushFailed', { error: told.error })}
        </small>
      )}
    </div>
  );
}

type ChatRetention = CaretakerConfig['chatRetention'];

function Retention({ saved, onSave }: { saved: ChatRetention; onSave: (change: { chatRetention: ChatRetention }) => void }) {
  const { t } = useTranslation();
  const [action, setAction] = useState<NonNullable<ChatRetention>['action'] | ''>(saved?.action ?? '');
  const [days, setDays] = useState(String(saved?.days ?? 30));
  const n = Number(days);
  const valid = !action || (Number.isInteger(n) && n >= 1);
  const changed = action !== (saved?.action ?? '') || (!!action && n !== saved?.days);

  return (
    <div className="form-group">
      <label htmlFor="general-retention">{t('general.retention')}</label>
      <select id="general-retention" value={action} onChange={(e) => setAction(e.target.value as typeof action)}>
        <option value="">{t('general.retentionKeep')}</option>
        <option value="archive">{t('general.retentionArchive')}</option>
        <option value="delete">{t('general.retentionDelete')}</option>
      </select>
      {action && (
        <>
          <label htmlFor="general-retention-days">{t('general.retentionDays')}</label>
          <input id="general-retention-days" type="number" min={1} step={1} value={days} onChange={(e) => setDays(e.target.value)} />
        </>
      )}
      {action === 'delete' && valid && <small className="general__warning">{t('general.retentionDeleteWarning', { days: n })}</small>}
      {changed && (
        <div>
          <button
            type="button"
            className={action === 'delete' ? 'app__confirm-btn app__confirm-btn--danger' : 'btn btn--primary'}
            disabled={!valid}
            onClick={() => onSave({ chatRetention: action ? { action, days: n } : undefined })}
          >
            {t(action === 'delete' ? 'general.retentionSaveDelete' : 'general.retentionSave')}
          </button>
        </div>
      )}
      <small>{t('general.retentionHint')}</small>
    </div>
  );
}
