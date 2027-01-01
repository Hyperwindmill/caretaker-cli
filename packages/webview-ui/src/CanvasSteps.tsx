// A plan or a checklist: canvases caretaker draws itself, so a status that
// changes shows at once, with no page to load again. Only the agent changes
// them; the user approves a plan, or answers it in the chat.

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

export function CanvasSteps({ canvas, hidden, onApprove }: { canvas: CanvasSummary; hidden: boolean; onApprove?: () => void }) {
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
          ) : (
            <>
              <span>{t(onApprove ? 'canvas.waitingHint' : 'canvas.waiting')}</span>
              {onApprove && <button className="canvas-steps__approve" onClick={onApprove}>{t('canvas.approve')}</button>}
            </>
          )}
        </footer>
      )}
    </div>
  );
}
