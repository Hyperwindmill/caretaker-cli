// Plans and checklists: canvases made of steps, each with a status the agent
// keeps up to date while it works. Pure rules, no disk.

import type { Canvas } from './store.js';

export type StepStatus = 'pending' | 'in_progress' | 'done' | 'skipped';

/** A phase of a plan, or an item of a checklist. */
export interface Step {
  /** Short ("1", "2"…), because the agent writes it at every change. */
  id: string;
  /** One line of Markdown. */
  title: string;
  /** Markdown; phases only. */
  details?: string;
  status: StepStatus;
}

export const STEP_STATUSES: readonly StepStatus[] = ['pending', 'in_progress', 'done', 'skipped'];
const MAX_STEPS = 200;
const MAX_TITLE_CHARS = 500;
const MAX_DETAILS_CHARS = 10_000;

/** What the agent sent as a list of steps. With `before`, a step that carries
 *  the id of one of them is that one, and keeps its status unless told
 *  otherwise. Throws what the agent must fix. */
export function readSteps(input: unknown, what: string, before: readonly Step[] = []): Step[] {
  if (!Array.isArray(input) || input.length === 0)
    throw new Error(`${what}s must be a list with at least one ${what}.`);
  if (input.length > MAX_STEPS) throw new Error(`no more than ${MAX_STEPS} ${what}s.`);
  const seen = new Set<string>();
  let last = Math.max(0, ...before.map((s) => Number(s.id)));
  return input.map((raw: unknown, i): Step => {
    const item = (typeof raw === 'string' ? { title: raw } : (raw ?? {})) as Record<
      string,
      unknown
    >;
    const title = String(item.title ?? item.text ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!title) throw new Error(`${what} ${i + 1} has no text.`);
    if (title.length > MAX_TITLE_CHARS)
      throw new Error(`${what} ${i + 1} is longer than ${MAX_TITLE_CHARS} characters.`);
    const details = typeof item.details === 'string' ? item.details.trim() : '';
    if (details.length > MAX_DETAILS_CHARS)
      throw new Error(
        `the details of ${what} ${i + 1} are longer than ${MAX_DETAILS_CHARS} characters.`,
      );
    if (item.status !== undefined && !STEP_STATUSES.includes(item.status as StepStatus))
      throw new Error(`the status of ${what} ${i + 1} must be one of ${STEP_STATUSES.join(', ')}.`);
    const given = item.id === undefined || item.id === null ? '' : String(item.id);
    const old = before.find((s) => s.id === given);
    // Ids in a new list mean nothing yet.
    if (given && before.length > 0 && !old)
      throw new Error(`there is no ${what} with id "${given}": leave the id out for a new one.`);
    if (old && seen.has(old.id)) throw new Error(`id "${old.id}" is there twice.`);
    if (old) seen.add(old.id);
    return {
      id: old?.id ?? String(++last),
      title,
      ...(details ? { details } : {}),
      status: (item.status as StepStatus | undefined) ?? old?.status ?? 'pending',
    };
  });
}

/** What the steps say, without how far they are. */
export const wordsOf = (steps: readonly Step[] = []): string =>
  JSON.stringify(steps.map(({ id, title, details }) => [id, title, details ?? '']));

export const isOver = (s: Step): boolean => s.status === 'done' || s.status === 'skipped';

/** "2 of 5 phases over, 3 pending": what the agent is told after a change. */
export function progressLine(steps: readonly Step[]): string {
  const next = steps.find((s) => !isOver(s));
  return `${steps.filter(isOver).length} of ${steps.length} over${next ? `, next: ${next.id} "${next.title}" (${next.status})` : ''}.`;
}

/** For the agent: every step with its id and status. */
export function stepsForAgent(canvas: Canvas): string {
  const steps = canvas.steps ?? [];
  const approval =
    canvas.kind !== 'plan'
      ? ''
      : canvas.approval === 'waiting'
        ? "Not approved yet: waiting for the user's answer.\n\n"
        : canvas.approval === 'given'
          ? 'Approved by the user.\n\n'
          : canvas.approval === 'discarded'
            ? 'Discarded: not to be carried out.\n\n'
            : '';
  const lines = steps.map(
    (s) =>
      `${s.id}. [${s.status}] ${s.title}${s.details ? `\n${s.details.replace(/^/gm, '   ')}` : ''}`,
  );
  return `${approval}${canvas.content ? `${canvas.content}\n\n` : ''}${lines.join('\n')}`;
}

/** The Markdown source, steps included: for paper and for the exports. It adds
 *  no words of its own, since the plan may be in any language. */
export function canvasSource(canvas: Pick<Canvas, 'content' | 'kind' | 'steps'>): string {
  if (!canvas.kind) return canvas.content;
  const steps = (canvas.steps ?? []).map((s) => {
    const title = s.status === 'skipped' ? `~~${s.title}~~` : s.title;
    const body = canvas.kind === 'plan' ? `**${title}**` : title;
    const details = s.details ? `\n\n${s.details.replace(/^(?=.)/gm, '  ')}\n` : '';
    return `- [${s.status === 'done' ? 'x' : ' '}] ${body}${details}`;
  });
  return [canvas.content, steps.join('\n')].filter(Boolean).join('\n\n');
}
