import { errorOf, serverText, type Coded } from './server_text.js';
import { dateLocale } from './i18n/index.js';
import { useCallback, useEffect, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { TAGS } from './i18n/tags.js';

interface ApiAccessStatus {
  port: number | null;
  portOverride: number | null;
  listener: ({ port: number; host: string; error?: string } & Coded) | null;
  tokens: { id: string; name: string; createdAt: string }[];
}

/** Settings for the token-authenticated API listener (a second port serving
 *  the REST routes to clients outside the browser). Talks to `/api/access`
 *  over plain HTTP: those routes exist only on the web server, which is why
 *  the tab is gated like Services/Voice in SettingsPanel. */
export function ApiAccessTab() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<ApiAccessStatus | null>(null);
  const [port, setPort] = useState('');
  const [name, setName] = useState('');
  const [created, setCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const call = useCallback(async (path: string, init?: RequestInit) => {
    setError(null);
    try {
      const res = await fetch(path, {
        ...init,
        headers: init?.body ? { 'content-type': 'application/json' } : undefined,
      });
      const data = await res.json();
      if (!res.ok) {
        setError(errorOf(data) ?? t('common.requestFailed', { status: res.status }));
        return null;
      }
      setStatus(data);
      return data as ApiAccessStatus & { token?: string };
    } catch {
      setError(t('common.noAnswer'));
      return null;
    }
  }, [t]);

  useEffect(() => {
    void call('/api/access').then((s) => {
      if (s) setPort(s.port === null ? '' : String(s.port));
    });
  }, [call]);

  const savePort = () =>
    call('/api/access/port', { method: 'PUT', body: JSON.stringify({ port: port.trim() === '' ? null : port }) });

  const createToken = async () => {
    const data = await call('/api/access/tokens', { method: 'POST', body: JSON.stringify({ name }) });
    if (!data?.token) return;
    setCreated(data.token);
    setCopied(false);
    setName('');
  };

  const revoke = async (id: string) => {
    setConfirmId(null);
    await call(`/api/access/tokens/${encodeURIComponent(id)}`, { method: 'DELETE' });
  };

  const copy = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created);
      setCopied(true);
    } catch {
      // Clipboard unavailable (insecure origin): the token stays selectable.
    }
  };

  if (!status) {
    return (
      <div className="glass-form">
        <h4>{t('apiAccess.title')}</h4>
        <div className="glass-form__body">
          <small className={error ? 'form-error' : undefined}>{error ?? t('common.loadingDots')}</small>
        </div>
      </div>
    );
  }

  const { listener, portOverride } = status;

  return (
    <div className="glass-form">
      <h4>{t('apiAccess.title')}</h4>
      <div className="glass-form__body">
        <div className="form-group">
          <label htmlFor="api-access-port">{t('apiAccess.port')}</label>
          <input
            id="api-access-port"
            type="number"
            min={1}
            max={65535}
            placeholder={t('apiAccess.portOff')}
            value={port}
            onChange={(e) => setPort(e.target.value)}
          />
          <small>
            <Trans t={t} i18nKey="apiAccess.portHint" shouldUnescape components={TAGS} />
          </small>
          <small>
            <Trans t={t} i18nKey="apiAccess.docsHint" components={{ ...TAGS, docs: <a href="/api/docs" target="_blank" rel="noreferrer" /> }} />
          </small>
          {portOverride !== null && (
            <small>
              <Trans t={t} i18nKey="apiAccess.portOverride" values={{ port: portOverride }} components={TAGS} />
            </small>
          )}
          <small role="status" aria-live="polite" className={listener?.error ? 'form-error' : undefined}>
            {!listener
              ? t('apiAccess.listenerOff')
              : listener.error
                ? t('apiAccess.listenerError', { port: listener.port, error: serverText(listener.error, listener) })
                : t('apiAccess.listenerOn', { host: listener.host, port: listener.port })}
          </small>
        </div>
        <div className="form-actions">
          <button type="button" className="btn btn--primary" onClick={savePort}>
            {t('apiAccess.savePort')}
          </button>
        </div>

        <div className="form-group">
          <label htmlFor="api-access-token-name">{t('apiAccess.tokens')}</label>
          {status.tokens.length === 0 ? (
            <small>{t('apiAccess.noTokens')}</small>
          ) : (
            <div className="settings-list">
              {status.tokens.map((token) => (
                <div className="settings-card" key={token.id}>
                  <div className="settings-card__body">
                    <div className="settings-card__title">{token.name}</div>
                    <div className="settings-card__metadata">
                      {t('apiAccess.created', { when: new Date(token.createdAt).toLocaleString(dateLocale()) })}
                    </div>
                  </div>
                  <div className="settings-card__actions">
                    {confirmId === token.id ? (
                      <>
                        <button type="button" className="btn btn--secondary btn--xs" onClick={() => revoke(token.id)}>
                          {t('apiAccess.confirmRevoke')}
                        </button>
                        <button type="button" className="btn btn--secondary btn--xs" onClick={() => setConfirmId(null)}>
                          {t('common.cancel')}
                        </button>
                      </>
                    ) : (
                      <button type="button" className="btn btn--secondary btn--xs" onClick={() => setConfirmId(token.id)}>
                        {t('apiAccess.revoke')}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="form-group">
          <input
            id="api-access-token-name"
            type="text"
            placeholder={t('apiAccess.namePlaceholder')}
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <div className="form-actions">
            <button type="button" className="btn btn--primary" onClick={createToken} disabled={!name.trim()}>
              {t('apiAccess.createToken')}
            </button>
          </div>
          {created && (
            <>
              <small>{t('apiAccess.copyNow')}</small>
              <input type="text" readOnly value={created} aria-label={t('apiAccess.newToken')} onFocus={(e) => e.target.select()} />
              <div className="form-actions">
                <button type="button" className="btn btn--secondary" onClick={copy}>
                  {t('apiAccess.copy')}
                </button>
                <button type="button" className="btn btn--secondary" onClick={() => setCreated(null)}>
                  {t('apiAccess.done')}
                </button>
                <span role="status" aria-live="polite" className="form-save-state">
                  {copied ? t('apiAccess.copied') : ''}
                </span>
              </div>
            </>
          )}
        </div>

        {error && (
          <small role="alert" className="form-error">
            {error}
          </small>
        )}
      </div>
    </div>
  );
}
