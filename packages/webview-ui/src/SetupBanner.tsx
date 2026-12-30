import { useTranslation } from 'react-i18next';
import type { SetupStep } from './setup_step.js';

export function SetupBanner({ step }: { step: SetupStep }) {
  const { t } = useTranslation();
  // The server closes in answer, which is what the page then shows (standalone.tsx).
  const done = () => void fetch('/api/setup/done', { method: 'POST' }).catch(() => {});
  return (
    <div className="update-banner" role="status">
      <div className="update-banner__text">
        {step.step === 'provider' && t('setup.provider')}
        {step.step === 'agent' && t('setup.agent')}
        {step.step === 'ready' && t('setup.ready', { agent: step.agent })}
      </div>
      {step.step === 'ready' && (
        <div className="update-banner__actions">
          <button type="button" className="btn btn--primary" onClick={done}>
            {t('setup.done')}
          </button>
        </div>
      )}
    </div>
  );
}
