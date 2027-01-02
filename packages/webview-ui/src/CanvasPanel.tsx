// The canvases on screen: a tab each, the page of the active one, and what the
// user can do with it. Used beside the chat and in the Canvas section.

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { CanvasSummary } from './bridge.js';
import { CanvasSteps, type PlanAnswer } from './CanvasSteps.js';
import { activeTab, linkToOpen, scrollOf } from './canvas_state.js';
import { AddIcon, CloseIcon, DetailsIcon, HidePanelIcon, MoreIcon, PinIcon, UnpinIcon } from './icons.js';
import type { PanelTool, ToolTab } from './panel_tools.js';
import { listenToFrame } from './plugin_frames.js';
import { useTheme } from './theme.js';

export async function canvasRequest(id: string, method: 'PATCH' | 'DELETE' | 'POST', body?: unknown): Promise<boolean> {
  const url = `/api/canvases/${id}${method === 'POST' ? '/copy' : ''}`;
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => null);
  return res?.ok ?? false;
}

/** The sandbox gives the page no origin, hence the "*" target. The address
 *  changes with the content and the theme only, so nothing else reloads it. */
function CanvasFrame({ canvas, hidden }: { canvas: CanvasSummary; hidden: boolean }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const scroll = useRef(0);
  const theme = useTheme();
  useEffect(() => {
    const frame = ref.current?.contentWindow;
    if (!frame) return;
    return listenToFrame(frame, (data) => {
      scroll.current = scrollOf(data) ?? scroll.current;
      const href = linkToOpen(data);
      // The page's scripts can say this too: only a click of the user counts.
      if (href && navigator.userActivation?.isActive !== false) window.open(href, '_blank', 'noopener');
    });
  }, []);
  return (
    <iframe
      ref={ref}
      className="canvas-panel__frame"
      hidden={hidden}
      title={canvas.name}
      src={`/canvas/${canvas.id}?r=${canvas.revision}&theme=${theme}`}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      onLoad={() => ref.current?.contentWindow?.postMessage({ caretaker: 1, type: 'scroll', y: scroll.current }, '*')}
    />
  );
}

/** Off screen, and the only frame allowed to open a dialog: the print one. */
function PrintFrame({ id }: { id: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  return (
    <iframe
      ref={ref}
      className="canvas-panel__print"
      aria-hidden
      tabIndex={-1}
      src={`/canvas/${id}?print`}
      sandbox="allow-scripts allow-modals"
      onLoad={() => ref.current?.contentWindow?.postMessage({ caretaker: 1, type: 'print' }, '*')}
    />
  );
}

export interface CanvasPanelProps {
  tabs: CanvasSummary[];
  activeId: string | null;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  /** The user's answer to a plan. Absent where no conversation is open. */
  onAnswer?: (plan: CanvasSummary, answer: PlanAnswer, notes: string) => Promise<boolean>;
  /** Absent where the panel cannot be hidden. */
  onHide?: () => void;
  /** Out of sight, with its pages as they are. */
  hidden?: boolean;
  /** The tab before them all, that is always there. */
  details?: { active: boolean; onActivate: () => void; content: ReactNode };
  /** What the + button offers, and the tabs opened with it. */
  tools?: { offered: PanelTool[]; tabs: ToolTab[]; activeId: string | null; onActivate: (id: string) => void };
}

/** The + button and its menu, which stays inside the bar. */
function AddTool({ tools }: { tools: PanelTool[] }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (left === null) return;
    const away = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setLeft(null);
    };
    const close = () => setLeft(null);
    document.addEventListener('mousedown', away);
    window.addEventListener('keydown', away);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', away);
      window.removeEventListener('blur', close);
    };
  }, [left]);
  return (
    <div className="canvas-panel__add" ref={ref}>
      <button
        className="canvas-panel__btn"
        title={t('terminal.open')}
        aria-label={t('terminal.open')}
        aria-haspopup="menu"
        aria-expanded={left !== null}
        onClick={(e) => {
          const at = e.currentTarget;
          const bar = at.closest('.canvas-panel__bar')!.clientWidth;
          setLeft(left === null ? Math.max(8, Math.min(at.offsetLeft, bar - 240)) : null);
        }}
      >
        <AddIcon size={15} />
      </button>
      {left !== null && (
        <div className="canvas-panel__menu" role="menu" style={{ left, right: 'auto' }}>
          {tools.map(({ id, name, Icon, why, open }) => (
            <button
              key={id}
              role="menuitem"
              className="canvas-panel__tool"
              disabled={!!why}
              onClick={() => {
                setLeft(null);
                open();
              }}
            >
              <Icon size={15} />
              <span>
                {name}
                {why && <small>{why}</small>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function CanvasPanel({ tabs, activeId, onActivate, onClose, onAnswer, onHide, hidden = false, details, tools }: CanvasPanelProps) {
  const { t } = useTranslation();
  const tool = tools?.tabs.find((tab) => tab.id === tools.activeId);
  const active = tool || details?.active ? undefined : activeTab(tabs, activeId);
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<CanvasSummary | null>(null);
  const [printing, setPrinting] = useState<{ id: string; n: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // A page is loaded when it is first looked at, then kept with its state.
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (active && !hidden && !seen.has(active.id)) setSeen(new Set([...seen, active.id]));
  }, [active, hidden, seen]);

  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(null), 4000);
    return () => clearTimeout(timer);
  }, [note]);

  useEffect(() => {
    if (!menuOpen && !deleting) return;
    const onDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenuOpen(false);
      setDeleting(null);
    };
    // A click inside the page never reaches this window: it only takes the focus.
    const onBlur = () => setMenuOpen(false);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
    };
  }, [menuOpen, deleting]);

  if (!active && !details) return null;

  const request = async (method: 'PATCH' | 'DELETE' | 'POST', id: string, body?: unknown, done?: string) => {
    const ok = await canvasRequest(id, method, body);
    setNote(ok ? (done ?? null) : t('canvas.failed'));
  };
  const finishRename = () => {
    if (!renaming) return;
    const before = tabs.find((c) => c.id === renaming.id)?.name;
    const name = renaming.name.trim();
    setRenaming(null);
    if (name && name !== before) void request('PATCH', renaming.id, { name });
  };
  const item = (label: string, act: () => void, danger = false) => (
    <button
      role="menuitem"
      className={danger ? 'canvas-panel__menu-danger' : undefined}
      onClick={() => {
        setMenuOpen(false);
        act();
      }}
    >
      {label}
    </button>
  );
  const download = (id: string, as: 'page' | 'source') => {
    const link = document.createElement('a');
    link.href = `/canvas/${id}/export?as=${as}`;
    link.download = '';
    link.click();
  };

  return (
    <section className="canvas-panel" aria-label={t(details ? 'details.panel' : 'canvas.title')}>
      <header className="canvas-panel__bar">
        <div className="canvas-panel__tabs" role="tablist">
          {details && (
            <div className={`canvas-panel__tab canvas-panel__tab--details${active || tool ? '' : ' canvas-panel__tab--active'}`}>
              <button role="tab" aria-selected={!active && !tool} onClick={details.onActivate}>
                <DetailsIcon size={14} />
                {t('details.tab')}
              </button>
            </div>
          )}
          {tabs.map((c) =>
            renaming?.id === c.id ? (
              <input
                key={c.id}
                className="canvas-panel__rename"
                aria-label={t('canvas.rename')}
                autoFocus
                maxLength={120}
                value={renaming.name}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setRenaming({ id: c.id, name: e.target.value })}
                onBlur={finishRename}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') finishRename();
                  if (e.key === 'Escape') setRenaming(null);
                }}
              />
            ) : (
              <div key={c.id} className={`canvas-panel__tab${c.id === active?.id ? ' canvas-panel__tab--active' : ''}`}>
                <button
                  role="tab"
                  aria-selected={c.id === active?.id}
                  title={c.name}
                  onClick={() => onActivate(c.id)}
                  onDoubleClick={() => setRenaming({ id: c.id, name: c.name })}
                >
                  {c.name}
                </button>
                <button className="canvas-panel__close" title={t('canvas.closeTab')} onClick={() => onClose(c.id)}>
                  <CloseIcon size={12} />
                </button>
              </div>
            ),
          )}
          {tools?.tabs.map(({ id, name, title, Icon, closeLabel, onClose: close }) => (
            <div key={id} className={`canvas-panel__tab canvas-panel__tab--tool${id === tool?.id ? ' canvas-panel__tab--active' : ''}`}>
              <button role="tab" aria-selected={id === tool?.id} title={title} onClick={() => tools.onActivate(id)}>
                <Icon size={14} />
                {name}
              </button>
              <button className="canvas-panel__close" title={closeLabel} onClick={close}>
                <CloseIcon size={12} />
              </button>
            </div>
          ))}
        </div>
        {tools && <AddTool tools={tools.offered} />}
        {note && <span className="canvas-panel__note" role="status">{note}</span>}
        {active && active.sessionId !== null && active.kind !== 'checklist' && (
          <button
            className={`canvas-panel__btn${active.saved ? ' canvas-panel__btn--on' : ''}`}
            title={active.saved ? t('canvas.unsave') : t('canvas.save')}
            aria-pressed={active.saved}
            onClick={() =>
              void request('PATCH', active.id, { saved: !active.saved }, active.saved ? t('canvas.unsavedNote') : t('canvas.savedNote'))
            }
          >
            {active.saved ? <UnpinIcon size={15} /> : <PinIcon size={15} />}
          </button>
        )}
        {active && <div className="canvas-panel__more" ref={menuRef}>
          <button
            className="canvas-panel__btn"
            title={t('canvas.more')}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <MoreIcon size={15} />
          </button>
          {menuOpen && (
            <div className="canvas-panel__menu" role="menu">
              {item(t('canvas.rename'), () => setRenaming({ id: active.id, name: active.name }))}
              {/* A checklist is the state of a work, not a document. */}
              {active.kind !== 'checklist' && (
                <>
                  {item(t('canvas.copy'), () =>
                    void request('POST', active.id, { name: t('canvas.copyName', { name: active.name }) }, t('canvas.copiedNote')),
                  )}
                  {item(t('canvas.pdf'), () => setPrinting({ id: active.id, n: (printing?.n ?? 0) + 1 }))}
                  {item(t('canvas.html'), () => download(active.id, 'page'))}
                  {active.format === 'markdown' && item(t('canvas.markdown'), () => download(active.id, 'source'))}
                </>
              )}
              {item(t('canvas.delete'), () => setDeleting(active), true)}
            </div>
          )}
        </div>}
        {onHide && (
          <button className="canvas-panel__btn" title={t('canvas.hide')} onClick={onHide}>
            <HidePanelIcon size={15} />
          </button>
        )}
      </header>
      <div className="canvas-panel__pages">
        {details && (
          <div className="chat-details" hidden={!!active || !!tool}>
            {details.content}
          </div>
        )}
        {tabs
          .filter((c) => (c.id === active?.id && !hidden) || seen.has(c.id))
          .map((c) =>
            c.kind ? (
              <CanvasSteps
                key={c.id}
                canvas={c}
                hidden={c.id !== active?.id}
                onAnswer={
                  onAnswer &&
                  (async (answer, notes) => {
                    const ok = await onAnswer(c, answer, notes);
                    if (!ok) setNote(t('canvas.planChanged'));
                    return ok;
                  })
                }
              />
            ) : (
              <CanvasFrame key={c.id} canvas={c} hidden={c.id !== active?.id} />
            ),
          )}
        {tools?.tabs.map((tab) => <Fragment key={tab.id}>{tab.render(hidden || tab.id !== tool?.id)}</Fragment>)}
      </div>
      {printing && <PrintFrame key={printing.n} id={printing.id} />}
      {deleting && (
        <div className="app__confirm-overlay" onClick={() => setDeleting(null)}>
          <div className="app__confirm-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="app__confirm-title">{t('canvas.delete')}</div>
            <p className="app__confirm-message">{t('canvas.deleteConfirm', { name: deleting.name })}</p>
            <div className="app__confirm-buttons">
              <button className="app__confirm-btn" onClick={() => setDeleting(null)}>{t('common.cancel')}</button>
              <button
                className="app__confirm-btn app__confirm-btn--danger"
                onClick={() => {
                  setDeleting(null);
                  void request('DELETE', deleting.id);
                }}
              >
                {t('common.delete')}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
