// What a click on a push notification wants opened: from the address, when the
// click opened the page, or told by the service worker to a page already open.

export interface NoticeLink {
  /** The conversation, or `task:<id>`. */
  id: string;
  /** Of a task. */
  projectId?: string;
}

export function noticeInAddress(search: string): NoticeLink | null {
  const query = new URLSearchParams(search);
  const id = query.get('open');
  return id ? { id, projectId: query.get('project') ?? undefined } : null;
}

/** A phone that wakes up finds its connection lost, and the page starts again a
 *  few seconds after the click: what was clicked is opened then too. */
const KEPT_MS = 10_000;
let last: { link: NoticeLink; at: number } | null = null;

export const clickedNotice = (now = Date.now()): NoticeLink | null => (last && now - last.at < KEPT_MS ? last.link : null);

export function keepNotice(link: NoticeLink, now = Date.now()): void {
  last = { link, at: now };
}

if (typeof window !== 'undefined' && document.documentElement.dataset.surface === 'web') {
  const link = noticeInAddress(window.location.search);
  if (link) {
    keepNotice(link);
    // Or a reload would open it again.
    window.history.replaceState(null, '', window.location.pathname);
  }
}

export function onNoticeClick(open: (link: NoticeLink) => void): () => void {
  const workers = navigator.serviceWorker;
  if (!workers) return () => {};
  const listener = ({ data }: MessageEvent) => {
    if (data?.type !== 'openNotice' || typeof data.notice?.id !== 'string' || data.notice.id === 'test') return;
    keepNotice(data.notice);
    open(data.notice);
  };
  workers.addEventListener('message', listener);
  return () => workers.removeEventListener('message', listener);
}
