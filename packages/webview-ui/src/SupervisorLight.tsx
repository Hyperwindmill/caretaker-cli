import { useTranslation } from 'react-i18next';
import type { SupervisorStatus } from './bridge.js';

/** Whether the supervisor can answer now: a light, with words when it cannot. */
export function SupervisorLight({ status, judging }: { status: SupervisorStatus; judging: boolean }) {
  const { t } = useTranslation();
  const state = judging ? 'judging' : status.state;
  const label = t(`supervisor.light.${state}`);
  const hint =
    state === 'failed'
      ? [t(`supervisor.failed.${status.failed ?? 'error'}`), t('supervisor.lightHint.failed'), status.detail?.slice(0, 300)]
          .filter(Boolean)
          .join('\n')
      : t(`supervisor.lightHint.${state}`);
  return (
    <span className={`supervisor-light supervisor-light--${state}`} role="status" aria-label={label} title={hint}>
      <span className="supervisor-light__dot" />
      {state !== 'ready' && state !== 'asleep' && <span className="supervisor-light__text">{label}</span>}
    </span>
  );
}
