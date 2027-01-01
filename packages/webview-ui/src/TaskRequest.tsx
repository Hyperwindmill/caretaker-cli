import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TaskRequestInfo } from './bridge.js';
import { errorOf } from './server_text.js';

/** As `GET /api/tasks/:id/request` answers (cli lib/task_request.ts). */
interface Preview {
  service: TaskRequestInfo['service'];
  host: string;
  base: string;
  commit: string;
  commits: number;
  title: string;
  body: string;
}

async function ask<T>(taskId: string, init?: RequestInit, more = ''): Promise<T> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/request${more}`, init);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(errorOf(body) ?? `HTTP ${res.status}`);
  return body as T;
}

/** The pull or merge request of a finished task: its link, or the user's words
 *  and yes to open it. Nothing when the project has no remote for one. */
export function TaskRequest({ taskId, request, mayTell }: {
  taskId: string;
  request?: TaskRequestInfo | null;
  /** Also the button that sends the task what the request got back: in a chat, its agent does. */
  mayTell?: boolean;
}) {
  const { t } = useTranslation();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [text, setText] = useState<{ title: string; body: string } | null>(null);
  const [error, setError] = useState('');
  /** Why there is no button: something to set up, not a failure. */
  const [missing, setMissing] = useState('');
  const [sending, setSending] = useState(false);

  const look = useCallback(
    () =>
      ask<{ preview: Preview | null }>(taskId).then(
        (r) => {
          setPreview(r.preview);
          setMissing('');
        },
        (err: Error) => {
          setPreview(null);
          setMissing(err.message);
        },
      ),
    [taskId],
  );
  // Again when it was opened, also from another window.
  useEffect(() => void look(), [look, request?.commit]);

  const send = async ({ base, commit }: Preview, { title, body }: { title: string; body: string }) => {
    setSending(true);
    setError('');
    try {
      await ask(taskId, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ base, commit, title, body }) });
      setText(null);
    } catch (err) {
      setError((err as Error).message);
      // What they say yes to next is what is there now; their words stay.
      await look();
    }
    setSending(false);
  };

  const tell = async () => {
    setSending(true);
    setError('');
    await ask(taskId, { method: 'POST' }, '/feedback').catch((err: Error) => setError(err.message));
    setSending(false);
  };

  const context = preview?.service ?? request?.service;
  const now = request?.now;
  // Closed or merged on the site: what comes next takes one of its own.
  const over = !!now && now.state !== 'open';
  const news = request && !over && preview && preview.commit !== request.commit;
  const mayOpen = !request || over;
  const state = now && [
    over ? t(`taskCard.request.${now.state as 'merged' | 'closed'}`) : now.checks && t(`taskCard.request.checks.${now.checks}`, { names: now.failed.join(', ') }),
    now.conflicts && t('taskCard.request.conflicts', { base: now.base }),
    now.comments?.length && t('taskCard.request.comments', { count: now.comments.length }),
  ].filter(Boolean).join(' · ');
  if (!request && !error && !missing && !preview?.commits) return null;
  return (
    <div className="task-merge__ask">
      {request && (
        <a className="task-request__link" href={request.url} target="_blank" rel="noreferrer">
          {t('taskCard.request.link', { context, number: request.number })}
        </a>
      )}
      {state && <span className={now?.checks === 'failed' || now?.conflicts ? 'task-merge__error' : 'task-merge__size'}>{state}</span>}
      {mayTell && !over && (now?.checks === 'failed' || now?.conflicts || !!now?.comments?.length) && (
        <button className="btn btn--primary btn--xs" disabled={sending} onClick={() => void tell()}>
          {t('taskCard.request.tell')}
        </button>
      )}
      {news && (
        <button className="btn btn--secondary btn--xs" disabled={sending} onClick={() => void send(preview, preview)}>
          {sending ? t('taskCard.request.running') : t('taskCard.request.update')}
        </button>
      )}
      {mayOpen && !text && preview && preview.commits > 0 && (
        <>
          <button className="btn btn--secondary btn--xs" onClick={() => setText({ title: preview.title, body: preview.body })}>
            {t('taskCard.request.button', { context })}
          </button>
          <span className="task-merge__size">{t('taskCard.request.where', { host: preview.host, base: preview.base })}</span>
        </>
      )}
      {mayOpen && text && preview && (
        <form
          className="task-request"
          onSubmit={(e) => {
            e.preventDefault();
            void send(preview, text);
          }}
        >
          <input
            aria-label={t('taskCard.request.title')}
            placeholder={t('taskCard.request.title')}
            value={text.title}
            maxLength={255}
            autoFocus
            onChange={(e) => setText({ ...text, title: e.target.value })}
          />
          <textarea
            aria-label={t('taskCard.request.body')}
            placeholder={t('taskCard.request.body')}
            value={text.body}
            rows={10}
            onChange={(e) => setText({ ...text, body: e.target.value })}
          />
          <div className="task-request__buttons">
            <button type="submit" className="btn btn--primary btn--xs" disabled={sending || !text.title.trim()}>
              {sending ? t('taskCard.request.running') : t('taskCard.request.send', { context, base: preview.base })}
            </button>
            <button type="button" className="btn btn--secondary btn--xs" disabled={sending} onClick={() => setText(null)}>
              {t('common.cancel')}
            </button>
            <span className="task-merge__size">{t('taskCard.request.pushes', { host: preview.host })}</span>
          </div>
        </form>
      )}
      {missing && !error && <span className="task-merge__size">{missing}</span>}
      {error && <span className="task-merge__error" role="alert">{error}</span>}
    </div>
  );
}
