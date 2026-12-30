// Tri-state confirm card shown inline at the bottom of the message
// list when the harness has requested permission for a `[!]`-gated
// tool. Mirrors the TUI labels: Run once / Always (this session) /
// Reject — same vocabulary the harness ConfirmDecision uses.

import type { ConfirmDecision } from './bridge.js';
import type { PendingConfirm } from './App.js';
import { LockIcon } from './icons.js';
import { dateLocale } from './i18n/index.js';
import { Trans, useTranslation } from 'react-i18next';

export interface ConfirmCardProps {
  pending: PendingConfirm;
  onDecide: (id: string, decision: ConfirmDecision) => void;
}

export function ConfirmCard({ pending, onDecide }: ConfirmCardProps) {
  const { t } = useTranslation();
  const argsText = argsJson(pending.args);
  return (
    <div className="confirm">
      <div className="confirm__header">
        <span className="confirm__icon"><LockIcon size={14} /></span>
        <span className="confirm__prompt">
          <Trans t={t} i18nKey="confirm.prompt" values={{ tool: pending.toolName }} components={{ tool: <code className="confirm__tool" /> }} />
        </span>
      </div>
      {pending.supervisor && (
        <p className="confirm__supervisor">
          {pending.supervisor.failed
            ? t(`supervisor.failed.${pending.supervisor.failed}`, { size: argsText.length.toLocaleString(dateLocale()) })
            : t('supervisor.doubt', { reason: pending.supervisor.reason || t('supervisor.noReason') })}
        </p>
      )}
      {argsText && <pre className="confirm__args">{argsText}</pre>}
      <div className="confirm__buttons">
        <button
          className="confirm__btn confirm__btn--primary"
          onClick={() => onDecide(pending.id, 'once')}
        >
          {t('confirm.once')}
        </button>
        <button className="confirm__btn" onClick={() => onDecide(pending.id, 'always')}>
          {t('confirm.always')}
        </button>
        <button
          className="confirm__btn confirm__btn--danger"
          onClick={() => onDecide(pending.id, 'reject')}
        >
          {t('confirm.reject')}
        </button>
      </div>
    </div>
  );
}

/** The whole of it (the box scrolls): nobody can approve what they cannot see. */
function argsJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? '';
  } catch {
    return '';
  }
}
