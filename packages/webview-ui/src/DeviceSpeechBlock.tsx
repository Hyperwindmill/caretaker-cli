import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { chooseDeviceSpeech, deviceLanguage, pickVoice, speakOnDevice, useDeviceSpeech, voicesFor } from './device_speech.js';

/** Voices and recognition of the browser or phone. Kept on the device, so not part of the
 *  form: a change counts at once. Nothing is shown where there are none (the desktop app). */
export function DeviceSpeechBlock({ lang, samples }: { lang: string; samples: Record<string, string> }) {
  const { t, i18n } = useTranslation();
  const { speak, listen, voice, voices, canListen } = useDeviceSpeech();
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  if (voices.length === 0 && !canListen) return null;

  const tag = deviceLanguage(lang, navigator.languages);
  const own = voicesFor(voices, tag);
  const offered = own.length > 0 ? own : voices;
  const used = pickVoice(voices, voice, tag);
  const place = new Intl.DisplayNames([i18n.language], { type: 'language' });
  const nameOf = (v: (typeof voices)[number]) => {
    const where = v.lang.replace(/_/g, '-');
    try {
      return `${v.name} (${place.of(where)})`;
    } catch {
      return `${v.name} (${where})`;
    }
  };

  const play = async () => {
    const ac = (abort.current = new AbortController());
    setError(null);
    setPlaying(true);
    try {
      await speakOnDevice(samples[tag.split('-')[0].toLowerCase()] ?? samples.en, tag, ac.signal);
    } catch (err) {
      setError(t('voice.listenFailed', { error: err instanceof Error ? err.message : String(err) }));
    } finally {
      setPlaying(false);
    }
  };

  return (
    <>
      <div className="form-group">
        <label>{t('voice.device.title')}</label>
        <small>{t('voice.device.hint')}</small>
      </div>
      {canListen && (
        <div className="form-group form-group--checkbox">
          <label htmlFor="voice-device-listen">
            <input
              id="voice-device-listen"
              type="checkbox"
              checked={listen}
              onChange={(e) => chooseDeviceSpeech({ listen: e.target.checked })}
            />
            {t('voice.device.listen')}
          </label>
          <small>{t('voice.device.listenHint')}</small>
        </div>
      )}
      {voices.length > 0 && (
        <div className="form-group form-group--checkbox">
          <label htmlFor="voice-device-speak">
            <input
              id="voice-device-speak"
              type="checkbox"
              checked={speak}
              onChange={(e) => chooseDeviceSpeech({ speak: e.target.checked })}
            />
            {t('voice.device.speak')}
          </label>
          <small>{t('voice.device.speakHint')}</small>
        </div>
      )}
      {voices.length > 0 && speak && (
        <div className="form-group">
          <select
            aria-label={t('voice.device.voice')}
            value={voices.some((v) => v.voiceURI === voice) ? voice : ''}
            onChange={(e) => chooseDeviceSpeech({ voice: e.target.value })}
          >
            <option value="">{used && used.voiceURI !== voice ? t('voice.device.automaticIs', { voice: used.name }) : t('voice.device.automatic')}</option>
            {offered.map((v) => (
              <option key={v.voiceURI} value={v.voiceURI}>
                {nameOf(v)}
              </option>
            ))}
          </select>
          {used && !used.localService && <small>{t('voice.device.online')}</small>}
          <div className="btn-row">
            <button type="button" className="btn btn--secondary" onClick={() => (playing ? abort.current?.abort() : void play())}>
              {playing ? t('voice.stop') : t('voice.device.try')}
            </button>
          </div>
          {error && <small className="form-error">{error}</small>}
        </div>
      )}
    </>
  );
}
