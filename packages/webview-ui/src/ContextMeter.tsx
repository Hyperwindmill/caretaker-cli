// How full the context is, when the conversation is compacted, and the line in
// the thread where it was.

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ContextUsage } from './bridge.js';
import type { CompactionItem } from './chat_state.js';
import { meterOf } from './compaction_state.js';
import { dateLocale } from './i18n/index.js';
import { WarningIcon } from './icons.js';
import { MarkdownText } from './MarkdownText.js';
import { useDismiss } from './use_dismiss.js';

export const num = (n: number) => n.toLocaleString(dateLocale());
const thousands = (n: number) => num(Math.round(n / 1_000));

export interface ContextActions {
  /** Compact now; absent where it cannot be asked. */
  compact?: () => void;
  /** While the agent works. */
  busy: boolean;
  /** To where the threshold is set: of the agent in use, or the general one. */
  change: (of: 'agent' | 'general') => void;
}

/** How much of the context is in use, and where it is compacted. */
export function MeterBar({ usage }: { usage: ContextUsage }) {
  const { fill, tick, tone } = meterOf(usage);
  if (fill === null) return null;
  return (
    <span className="context-meter__bar">
      <span className="composer__usage-bar">
        <span className={`composer__usage-progress${tone ? ` composer__usage-progress--${tone}` : ''}`} style={{ width: `${fill}%` }} />
      </span>
      {tick !== null && <span className="context-meter__tick" style={{ left: `${tick}%` }} />}
    </span>
  );
}

export function ContextMeter({ usage, actions }: { usage: ContextUsage; actions?: ContextActions }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useDismiss(root, open, () => setOpen(false));
  const { lastTokens, contextWindow, percent, compaction } = usage;
  const { dead } = meterOf(usage);

  const rule =
    compaction?.mode === 'percent'
      ? t('compaction.atPercent', { value: compaction.value })
      : compaction?.mode === 'tokens'
        ? t('compaction.atTokens', { value: thousands(compaction.value!) })
        : compaction?.mode === 'off'
          ? t('compaction.isOff')
          : compaction
            ? t('compaction.byAgent')
            : null;
  const act = (action: () => void) => () => {
    setOpen(false);
    action();
  };

  return (
    <div className="context-meter" ref={root}>
      <button type="button" className="context-meter__button" onClick={() => setOpen(!open)} aria-expanded={open} title={t('compaction.open')}>
        <span className="composer__usage-bar-label">
          <span>
            {contextWindow
              ? t('composer.usage', { used: num(lastTokens), window: num(contextWindow) })
              : t('composer.usageTokens', { used: num(lastTokens) })}
          </span>
          <span className="context-meter__right">
            {percent !== null && <b>{percent}%</b>}
            {dead ? (
              <span className="compaction-warning">
                <WarningIcon size={11} /> {t('compaction.disabled')}
              </span>
            ) : (
              rule && <span>{rule}</span>
            )}
          </span>
        </span>
        <MeterBar usage={usage} />
      </button>
      {open && (
        <div className="context-meter__popover" role="dialog" aria-label={t('compaction.title')}>
          <strong>{t('compaction.title')}</strong>
          <dl>
            <dt>{t('compaction.used')}</dt>
            <dd>{t('compaction.tokens', { value: num(lastTokens) })}</dd>
            <dt>{t('compaction.window')}</dt>
            <dd>{contextWindow ? t('compaction.tokens', { value: num(contextWindow) }) : t('compaction.unknown')}</dd>
            {compaction && (
              <>
                <dt>{t('compaction.name')}</dt>
                <dd>
                  {compaction.at !== null
                    ? t('compaction.atExactly', { value: num(compaction.at) })
                    : t(`compaction.${dead ? 'deadShort' : compaction.mode === 'agent' ? 'byAgentLong' : 'offShort'}`)}
                  {compaction.mode !== 'agent' && <small>{t(compaction.own ? 'compaction.fromAgent' : 'compaction.fromGeneral')}</small>}
                </dd>
              </>
            )}
          </dl>
          {dead && compaction && (
            <p className="compaction-warning">
              <WarningIcon size={13} />
              <span>{t('compaction.deadWhy', { value: compaction.value, model: compaction.model })}</span>
            </p>
          )}
          {actions && compaction && (
            <div className="context-meter__actions">
              {actions.compact && (
                <button
                  type="button"
                  className="btn btn--secondary"
                  disabled={actions.busy}
                  title={actions.busy ? t('compaction.nowBusy') : undefined}
                  onClick={act(actions.compact)}
                >
                  {t('compaction.now')}
                </button>
              )}
              {compaction.mode !== 'agent' && (
                <button
                  type="button"
                  className={`btn ${dead ? 'btn--primary' : 'btn--secondary'}`}
                  onClick={act(() => actions.change(dead || compaction.own ? 'agent' : 'general'))}
                >
                  {t(dead ? 'compaction.setTokens' : 'compaction.change')}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function CompactionLine({ item }: { item: CompactionItem }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { info, note } = item;
  const body = useRef<HTMLDivElement>(null);
  // At the end of the thread it would open under the message box.
  useEffect(() => {
    if (open) body.current?.scrollIntoView({ block: 'nearest' });
  }, [open]);
  return (
    <div className="compaction" title={info ? undefined : t('compaction.runningHint')}>
      <div className="compaction__line">
        {info ? (
          <button type="button" className="compaction__label" onClick={() => setOpen(!open)} aria-expanded={open}>
            {t('compaction.done', { before: num(info.before), after: num(info.after) })}
            <u>{t(open ? 'compaction.hide' : 'compaction.show')}</u>
          </button>
        ) : (
          <span className="compaction__label" role="status">
            <span className="compaction__spinner" /> {t('compaction.running')}
          </span>
        )}
      </div>
      {open && info && (
        <div className="compaction__body" ref={body}>
          <p>{t(info.kind === 'light' ? 'compaction.lightHint' : 'compaction.summaryHint')}</p>
          {note && <MarkdownText content={note} />}
        </div>
      )}
    </div>
  );
}
