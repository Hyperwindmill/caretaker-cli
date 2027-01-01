import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TaskRequestInfo } from './bridge.js';
import { errorOf } from './server_text.js';

/** As `GET <of>/request` answers (cli lib/task_request.ts). */
interface Preview {
  service: TaskRequestInfo['service'];
  host: string;
  base: string;
  commit: string;
  commits: number;
  title: string;
  body: string;
  /** Files not committed yet, in a conversation's worktree. */
  changes?: number;
}

async function ask<T>(of: string, init?: RequestInit, more = ''): Promise<T> {
  const res = await fetch(`${of}/request${more}`, init);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(errorOf(body) ?? `HTTP ${res.status}`);
  return body as T;
}

/** The pull or merge request of a finished task or of a
 *  conversation's branch: its link, or the user's words
 *  and yes to open it. Nothing when the project has no remote for one. */
export function TaskRequest({ of, again, onDone, request: given, mayTell }: {
  /** The address of the task or conversation. */
  of: string;
  /** Looked at again when it changes. */
  again?: unknown;
  /** Opened, or given the new commits. */
  onDone?: () => void;
  /** A task's. A conversation's comes with the answer. */
  request?: TaskRequestInfo | null;
  /** Also the button that sends the task what the request got back: in a chat, its agent does. */
  mayTell?: boolean;
}) {
  const { t } = useTranslation();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [own, setOwn] = useState<TaskRequestInfo | null>(null);
  const request = given ?? own;
  const [text, setText] = useState<{ title: string; body: string } | null>(null);
  const [error, setError] = useState('');
  /** Why there is no button: something to set up, not a failure. */
  const [missing, setMissing] = useState('');
  const [sending, setSending] = useState(false);

  const look = useCallback(
    () =>
      ask<{ preview: Preview | null; request?: TaskRequestInfo }>(of).then(
        (r) => {
          setPreview(r.preview);
          setOwn(r.request ?? null);
          setMissing('');
        },
        (err: Error) => {
          setPreview(null);
          setMissing(err.message);
        },
      ),
    [of],
  );
  // Again when it was opened, also from another window.
  useEffect(() => void look(), [look, given?.commit, again]);

  const send = async ({ base, commit, changes }: Preview, { title, body }: { title: string; body: string }) => {
    setSending(true);
    setError('');
    try {
      await ask(of, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ base, commit, changes, title, body }) });
      setText(null);
      onDone?.();
    } catch (err) {
      setError((err as Error).message);
    }
    // What they say yes to next is what is there now; words not sent stay.
    await look();
    setSending(false);
  };

  const tell = async () => {
    setSending(true);
    setError('');
    await ask(of, { method: 'POST' }, '/feedback').catch((err: Error) => setError(err.message));
    setSending(false);
  };

  const context = preview?.service ?? request?.service;
  const now = request?.now;
  // Closed or merged on the site: what comes next takes one of its own.
  const over = !!now && now.state !== 'open';
  const fresh = !!preview && (preview.commit !== request?.commit || !!preview.changes);
  const news = request && !over && fresh;
  const some = !!preview && (preview.commits > 0 || !!preview.changes);
  // What it took in when it was merged is not for another.
  const mayOpen = !request || (over && (now.state === 'closed' || fresh));
  const uncommitted = !!preview?.changes && t('taskCard.merge.changes', { count: preview.changes });
  const state = now && [
    over ? t(`taskCard.request.${now.state as 'merged' | 'closed'}`) : now.checks && t(`taskCard.request.checks.${now.checks}`, { names: now.failed.join(', ') }),
    now.conflicts && t('taskCard.request.conflicts', { base: now.base }),
    now.comments?.length && t('taskCard.request.comments', { count: now.comments.length }),
  ].filter(Boolean).join(' · ');
  if (!request && !error && !missing && !some) return null;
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
        <button className="btn btn--secondary btn--xs" disabled={sending} title={uncommitted || undefined} onClick={() => void send(preview, preview)}>
          {sending ? t('taskCard.request.running') : t('taskCard.request.update')}
        </button>
      )}
      {mayOpen && !text && preview && some && (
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
            <span className="task-merge__size">{[uncommitted, t('taskCard.request.pushes', { host: preview.host })].filter(Boolean).join(' · ')}</span>
          </div>
        </form>
      )}
      {missing && !error && <span className="task-merge__size">{missing}</span>}
      {error && <span className="task-merge__error" role="alert">{error}</span>}
    </div>
  );
}
