import { refusalOf } from './server_text.js';
import { useState } from 'react';
import type { BuiltinInstallProgress, BuiltinVoiceStatus } from './bridge.js';
import { splitNdjsonLines } from './voice_backend_utils.js';
import { Trans, useTranslation } from 'react-i18next';
import i18n from './i18n/index.js';

const MB = 1024 * 1024;

function sizeLabel(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / MB))} MB`;
}

function progressText(p: BuiltinInstallProgress): string | null {
  if (p.step === 'done' || p.step === 'error') return null;
  const what = i18n.t(p.step === 'runtime' ? 'voice.builtin.runtime' : 'voice.builtin.voice');
  const pct = p.total > 0 ? ` ${Math.floor((p.received / p.total) * 100)}%` : '';
  return `${what}: ${p.file}${pct}`;
}

export interface BuiltinVoiceBlockProps {
  status: BuiltinVoiceStatus;
  onStatusChange: (status: BuiltinVoiceStatus) => void;
  /** Selected built-in language id (form state, not saved yet). */
  language: string;
  onLanguageChange: (id: string) => void;
  voice: string;
  onVoiceChange: (voice: string) => void;
}

/** The built-in (in-process) voice: language install/delete with streamed
 *  progress — the same ndjson pattern as VoiceBackendBlock — plus language and
 *  voice pickers. */
export function BuiltinVoiceBlock({
  status,
  onStatusChange,
  language,
  onLanguageChange,
  voice,
  onVoiceChange,
}: BuiltinVoiceBlockProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const loadError = status.runtime.loadError;
  const selected = status.languages.find((l) => l.id === language);
  const query = `?language=${encodeURIComponent(language)}`;
  // The language's own default voice first; the bundles share one voice set.
  const voices = selected
    ? [selected.nativeVoice, ...status.voices.filter((v) => v !== selected.nativeVoice)]
    : status.voices;

  const install = async () => {
    setBusy(true);
    setError(null);
    setProgress(t('voice.starting'));
    try {
      const res = await fetch(`/api/voice/builtin/install${query}`, { method: 'POST' });
      if (!res.ok || !res.body) {
        setError((await refusalOf(res)) || t('voice.builtin.installFailed'));
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const { lines, remainder } = splitNdjsonLines(buffer, decoder.decode(value, { stream: true }));
        buffer = remainder;
        for (const line of lines) {
          let p: BuiltinInstallProgress;
          try {
            p = JSON.parse(line) as BuiltinInstallProgress;
          } catch {
            continue;
          }
          if (p.step === 'done') onStatusChange(p.status);
          else if (p.step === 'error') setError(p.message);
          else setProgress(progressText(p));
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const remove = async () => {
    setConfirmingDelete(false);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/voice/builtin/delete${query}`, { method: 'POST' });
      if (res.ok) onStatusChange((await res.json()) as BuiltinVoiceStatus);
      else setError((await refusalOf(res)) || t('voice.deleteFailed'));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="form-group">
      <label htmlFor="voice-builtin-language">
        {t('voice.builtinVoice')}{' '}
        {loadError ? <em>{t('voice.builtin.unavailable')}</em> : <em>{t('voice.builtin.recommended')}</em>}
      </label>
      {loadError ? (
        <small className="form-error">{loadError}</small>
      ) : (
        <>
          <select
            id="voice-builtin-language"
            value={language}
            onChange={(e) => {
              onLanguageChange(e.target.value);
              setConfirmingDelete(false);
            }}
          >
            {!selected && <option value={language}>{language || t('voice.builtin.selectLanguage')}</option>}
            {status.languages.map((l) => (
              <option key={l.id} value={l.id}>
                {l.id} ({l.code}) — {l.installed ? t('voice.builtin.installed') : t('voice.builtin.notInstalled', { size: sizeLabel(l.bytes) })}
              </option>
            ))}
          </select>
          {selected && (
            <div className="voice-backend-status">
              <span>
                {progress ??
                  (selected.installed
                    ? t('voice.builtin.installedSize', { size: sizeLabel(selected.bytes) })
                    : t('voice.builtin.downloads', { size: sizeLabel(selected.bytes) }))}
              </span>
              {!selected.installed && (
                <button type="button" className="btn btn--primary" onClick={install} disabled={busy}>
                  {busy ? t('voice.builtin.installing') : t('voice.builtin.install')}
                </button>
              )}
              {selected.installed && (
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={confirmingDelete ? remove : () => setConfirmingDelete(true)}
                  disabled={busy}
                >
                  {confirmingDelete ? t('common.reallyDelete') : t('common.delete')}
                </button>
              )}
            </div>
          )}
          {error && <small className="form-error">{error}</small>}
          <label htmlFor="voice-builtin-voice" style={{ marginTop: '0.6em' }}>
            {t('voice.builtin.voice')}
          </label>
          <select id="voice-builtin-voice" value={voice} onChange={(e) => onVoiceChange(e.target.value)}>
            {voice && !voices.includes(voice) && <option value={voice}>{voice}</option>}
            {voices.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
          <small>
            {t('voice.builtin.hint')}
          </small>
        </>
      )}
      <small>
        <Trans
          t={t}
          i18nKey="voice.builtin.credits"
          components={{
            model: <a href="https://huggingface.co/kyutai/pocket-tts" target="_blank" rel="noreferrer" />,
            export: <a href="https://huggingface.co/Alias-Alias/pocket-3-3-0-tts-onnx" target="_blank" rel="noreferrer" />,
          }}
        />
      </small>
    </div>
  );
}
