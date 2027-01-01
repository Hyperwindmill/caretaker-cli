// A plan or a checklist: canvases caretaker draws itself, so a status that
// changes shows at once, with no page to load again. Only the agent changes
// them; the user answers a plan, with the buttons or in the chat.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CanvasSummary, StepStatus } from './bridge.js';
import { stepsOver } from './canvas_state.js';
import { StepDoneIcon, StepPendingIcon, StepRunningIcon, StepSkippedIcon } from './icons.js';
import { MarkdownText } from './MarkdownText.js';

const ICONS = { pending: StepPendingIcon, in_progress: StepRunningIcon, done: StepDoneIcon, skipped: StepSkippedIcon };

export function StepMark({ status, size = 18 }: { status: StepStatus; size?: number }) {
  const { t } = useTranslation();
  const Icon = ICONS[status];
  return (
    <span className={`step-mark step-mark--${status}`} role="img" aria-label={t(`canvas.step.${status}`)} title={t(`canvas.step.${status}`)}>
      <Icon size={size} />
    </span>
  );
}

export type PlanAnswer = 'approve' | 'change' | 'discard';

interface CanvasStepsProps {
  canvas: CanvasSummary;
  hidden: boolean;
  /** False when the plan is not the one on screen any more. */
  onAnswer?: (answer: PlanAnswer, notes: string) => Promise<boolean>;
}

export function CanvasSteps({ canvas, hidden, onAnswer }: CanvasStepsProps) {
  const { t } = useTranslation();
  const steps = canvas.steps ?? [];
  const over = stepsOver(canvas);
  return (
    <div className={`canvas-steps canvas-steps--${canvas.kind}`} hidden={hidden}>
      <div className="canvas-steps__scroll">
        <div className="canvas-steps__page">
          {canvas.content && <MarkdownText content={canvas.content} />}
          <div className="canvas-steps__progress">
            <progress value={over} max={steps.length} aria-label={t('canvas.progress')} />
            <span>{t('canvas.stepsOver', { done: over, count: steps.length })}</span>
          </div>
          <ol className="canvas-steps__list">
            {steps.map((s) => (
              <li key={s.id} className={`canvas-steps__step canvas-steps__step--${s.status}`} aria-current={s.status === 'in_progress' ? 'step' : undefined}>
                <StepMark status={s.status} />
                <div className="canvas-steps__text">
                  <div className="canvas-steps__title"><MarkdownText content={s.title} inline /></div>
                  {s.details && <MarkdownText content={s.details} />}
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
      {canvas.approval && (
        <footer className="canvas-steps__answer">
          {canvas.approval === 'given' ? (
            <span className="canvas-steps__approved"><StepDoneIcon size={15} /> {t('canvas.approved')}</span>
          ) : canvas.approval === 'waiting' && onAnswer ? (
            <PlanQuestion onAnswer={onAnswer} />
          ) : (
            <span>{t(canvas.approval === 'waiting' ? 'canvas.waiting' : 'canvas.discarded')}</span>
          )}
        </footer>
      )}
    </div>
  );
}

/** Yes at once; anything else opens the notes, which a request for changes needs. */
function PlanQuestion({ onAnswer }: { onAnswer: (answer: PlanAnswer, notes: string) => Promise<boolean> }) {
  const { t } = useTranslation();
  const [notes, setNotes] = useState<string | null>(null);
  const answer = (what: PlanAnswer) => void onAnswer(what, notes ?? '').then((ok) => ok && setNotes(null));
  if (notes === null) {
    return (
      <>
        <button className="canvas-steps__button" onClick={() => setNotes('')}>{t('canvas.reject')}</button>
        <button className="canvas-steps__button canvas-steps__button--main" onClick={() => answer('approve')}>{t('canvas.approve')}</button>
      </>
    );
  }
  return (
    <>
      <textarea
        className="canvas-steps__notes"
        autoFocus
        rows={3}
        aria-label={t('canvas.notes')}
        placeholder={t('canvas.notes')}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setNotes(null);
        }}
      />
      <button className="canvas-steps__button" onClick={() => setNotes(null)}>{t('common.cancel')}</button>
      <button className="canvas-steps__button canvas-steps__button--danger" onClick={() => answer('discard')}>{t('canvas.discard')}</button>
      <button className="canvas-steps__button canvas-steps__button--main" disabled={!notes.trim()} onClick={() => answer('change')}>{t('canvas.askChanges')}</button>
    </>
  );
}
