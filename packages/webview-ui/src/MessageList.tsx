import { AttachedImage } from './AttachedImage.js';
import { CompactionLine } from './ContextMeter.js';
import { Fragment, memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import type { ChatItem, CycleItem } from './chat_state.js';
import { cycleOutcomeLabel, cycleRoleLabel } from './task_timeline.js';
import type { CanvasSummary, ChatMatch, ToolDraft } from './bridge.js';
import { StepMark } from './CanvasSteps.js';
import { canvasCall, stepsOver, writesCanvas, type CanvasCall } from './canvas_state.js';
import { taskCall, taskNow, type TaskCall, type TaskCards } from './task_card.js';
import { TaskMerge } from './TaskMerge.js';
import { TaskRequest } from './TaskRequest.js';
import { Mark } from './ChatSidebar.js';
import { MarkdownText } from './MarkdownText.js';
import { groupCompactItems } from './compactGroups.js';
import { pathInFolder } from './code_files.js';
import type { Place } from './editor/editor.js';
import { daySeparators, fullDateTime, shortTime } from './message_time.js';
import { draftText, prettyArgs, popoverPosition, resultMetric, toolFile, toolView, type ToolKind } from './toolFormat.js';
import {
  AgentIcon, ContextIcon, CommandIcon, ConversationIcon, DeleteIcon, EditFileIcon, EmailIcon, FindIcon, FolderIcon, GitIcon,
  MemoryIcon, MoveIcon, OpenFolderIcon, PlanIcon, SearchIcon, ShellIcon, SkillIcon, TodoIcon, WakeIcon, WebIcon, WriteIcon,
} from './icons.js';
import type { ComponentType } from 'react';
import { CanvasIcon, CodeIcon, DocIcon, ThinkingIcon, ToolIcon, SpinnerIcon, ResultArrowIcon, SupervisorIcon, WarningIcon, SettingsIcon, TaskIcon } from './icons.js';
import { rememberThinking, thinkingOpenByDefault } from './thinking_default.js';
import logo from './caretaker_cli.png';
import { dateLocale } from './i18n/index.js';
import { useTranslation } from 'react-i18next';

export interface MessageListProps {
  /** Opens a file of `filesDir` beside the chat. Stable, as the others. */
  onOpenFile?: (path: string, place: Place) => void;
  filesDir?: string;
  items: ChatItem[];
  sessionId?: string | null;
  trailing?: ReactNode;
  isStreaming?: boolean;
  agentName?: string;
  /** Task log: render tool calls as compact left-aligned bubbles (no persisted
   *  results there), instead of full-width <details> blocks. */
  compact?: boolean;
  /** Task timeline: a cycle card opens its session when this is set. Keep it
   *  reference-stable (useCallback), like `items`. */
  onOpenCycle?: (item: CycleItem) => void;
  /** Canvases of the conversation: with these, the calls that made them are
   *  cards that open them. Reference-stable, both. */
  canvases?: CanvasSummary[];
  onOpenCanvas?: (id: string) => void;
  /** With these, the calls that started a task or wrote to it are cards that
   *  say how it is going. Reference-stable. */
  taskCards?: TaskCards;
  /** What keeps the chat still: a call being written, or the supervisor judging one. */
  activity?: 'canvas' | 'tool' | 'supervisor';
  /** The command that makes a worktree ready, '' for none yet. */
  preparing?: string | null;
  /** Tool calls that have not begun. Reference-stable, like `items`. */
  drafts?: ToolDraft[];
  /** Scrolls to this message once, when it is there. */
  goTo?: ChatMatch | null;
}

const STICK_THRESHOLD = 100;

/** Memoized: the composer draft lives in `App` state, so this list re-renders on
 *  every keystroke unless it can bail out. That bail-out only works while callers
 *  keep `items` and `trailing` reference-stable — pass a `useMemo`'d array, never
 *  one built inline in JSX.
 *  ponytail: memoization + a cached parser, no virtualization. If a conversation
 *  ever gets heavy enough that the DOM itself is the bottleneck, the escalation is
 *  `content-visibility` on the heavy blocks first, a windowing library only after. */
export const MessageList = memo(function MessageList({
  items,
  sessionId = null,
  trailing,
  isStreaming,
  agentName,
  compact = false,
  onOpenCycle,
  canvases,
  onOpenCanvas,
  onOpenFile,
  filesDir,
  taskCards,
  activity,
  preparing,
  drafts,
  goTo,
}: MessageListProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const prevItemsLengthRef = useRef(items.length);
  // Whether the view is pinned to the bottom. Starts true so opening a
  // chat/task lands on the latest content; the scroll handler flips it off the
  // moment the user scrolls up, and back on when they return to the bottom.
  const stickRef = useRef(true);

  const onScroll = () => {
    const c = containerRef.current;
    if (!c) return;
    stickRef.current = c.scrollHeight - c.scrollTop - c.clientHeight <= STICK_THRESHOLD;
  };

  useEffect(() => {
    // Another conversation is about to come: it opens at its end.
    if (items.length === 0) stickRef.current = true;
    const container = containerRef.current;
    if (!container) return;

    const grew = items.length > prevItemsLengthRef.current;
    prevItemsLengthRef.current = items.length;

    // Sending your own message re-pins to the bottom, matching every chat app.
    const lastIsUser = items.length > 0 && items[items.length - 1]!.kind === 'user';
    if (grew && lastIsUser) stickRef.current = true;

    // Otherwise only follow new content when the user is already at the bottom.
    // Scroll the container directly (not scrollIntoView, which walks every
    // scrollable ancestor and can jerk the surrounding task layout). 'instant'
    // overrides the CSS smooth-scroll so high-frequency streaming doesn't lag.
    if (stickRef.current) {
      container.scrollTo({ top: container.scrollHeight, behavior: 'instant' });
    }
  }, [items, trailing, isStreaming, drafts]);

  // At the end it stays there when it gets shorter, as with a phone's keyboard.
  const nothing = items.length === 0 && !trailing && !isStreaming;
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const sizes = new ResizeObserver(() => {
      if (stickRef.current) container.scrollTo({ top: container.scrollHeight, behavior: 'instant' });
    });
    sizes.observe(container);
    return () => sizes.disconnect();
  }, [nothing]);

  // After the effect above, which goes to the bottom of a conversation just opened.
  const goneTo = useRef<ChatMatch | null>(null);
  useEffect(() => {
    if (!goTo || goneTo.current === goTo) return;
    // One turn may be several bubbles of the same time: the one with the words.
    const said = items.filter((i) => (i.kind === 'user' || i.kind === 'assistant') && i.createdAt === goTo.at) as { text: string }[];
    if (said.length === 0) return;
    const index = Math.max(0, said.findIndex((i) => i.text.includes(goTo.hit)));
    const times = containerRef.current?.querySelectorAll(`time[datetime="${CSS.escape(goTo.at)}"]`);
    const bubble = times?.[index]?.closest('.bubble');
    if (!bubble) return;
    goneTo.current = goTo;
    stickRef.current = false;
    bubble.scrollIntoView({ block: 'start', behavior: 'instant' });
    bubble.classList.add('bubble--found');
  }, [items, goTo]);

  // One render-group per row; a day separator goes before the row that starts a
  // new calendar day. Compact rows are dated by their first item.
  const rows = useMemo(() => {
    const groups = compact ? groupCompactItems(items) : items.map((item, i) => ({ kind: 'single' as const, key: i, item }));
    const seps = daySeparators(
      groups.map((g) => (g.kind === 'tool-row' ? g.items[0]!.createdAt : g.item.createdAt)),
      new Date(),
    );
    return groups.map((g, i) => ({ group: g, separator: seps[i] }));
  }, [items, compact]);

  if (nothing) {
    return (
      <div className="messages messages--empty">
        <p>{t('chat.empty')}</p>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="messages" onScroll={onScroll}>
      {rows.map(({ group: g, separator }) => (
        <Fragment key={g.key}>
          {separator && (
            <div key="sep" className="day-separator" role="separator">
              {separator}
            </div>
          )}
          {g.kind === 'tool-row' ? (
            <div key="row" className="tool-bubble-row">
              {g.items.map((item, j) => (
                <Item key={j} item={item} sessionId={sessionId} compact={compact} onOpenCycle={onOpenCycle} />
              ))}
            </div>
          ) : (
            <Item
              key="row"
              item={g.item}
              sessionId={sessionId}
              compact={compact}
              agentName={g.item.kind === 'assistant' ? agentName : undefined}
              onOpenCycle={onOpenCycle}
              canvases={g.item.kind === 'tool' ? canvases : undefined}
              onOpenCanvas={onOpenCanvas}
              onOpenFile={onOpenFile}
              filesDir={filesDir}
              taskCards={g.item.kind === 'tool' ? taskCards : undefined}
            />
          )}
        </Fragment>
      ))}
      {trailing}
      {drafts?.map((d) => !writesCanvas(d.name) && <DraftBlock key={d.index} draft={d} />)}
      {isStreaming && (
        <div className="messages__loading-indicator">
          <img src={logo} alt={t('common.loading')} className="messages__loading-logo" />
          <span className={`messages__loading-text ${preparing ? 'messages__loading-text--command' : ''}`}>
            {typeof preparing === 'string'
              ? t(preparing ? 'chat.worktreeBootstrap' : 'chat.worktreePreparing', { command: preparing })
              : t(activity ? ACTIVITY[activity] : 'chat.thinking', { agent: agentName || 'Caretaker' })}
          </span>
        </div>
      )}
    </div>
  );
});

const ACTIVITY = { canvas: 'canvas.writing', tool: 'chat.writingCall', supervisor: 'supervisor.judging' } as const;

const KIND_ICONS: Record<ToolKind, ComponentType<{ size?: number }>> = {
  read: DocIcon, write: WriteIcon, edit: EditFileIcon, delete: DeleteIcon, move: MoveIcon, list: OpenFolderIcon,
  search: SearchIcon, find: FindIcon, shell: ShellIcon, fetch: WebIcon, webSearch: WebIcon, memory: MemoryIcon,
  conversation: ConversationIcon, skill: SkillIcon, command: CommandIcon, agent: AgentIcon, email: EmailIcon,
  wake: WakeIcon, terminal: ShellIcon, worktree: GitIcon, workspace: FolderIcon, context: ContextIcon, task: TaskIcon, plan: PlanIcon, todo: TodoIcon,
};

function ToolKindIcon({ kind, size }: { kind: ToolKind | null; size: number }) {
  const Icon = kind ? KIND_ICONS[kind] : ToolIcon;
  return <Icon size={size} />;
}

/** A call the model is still writing: how it starts, its size, and its last
 *  lines, so that one gone astray can be seen and stopped. */
function DraftBlock({ draft }: { draft: ToolDraft }) {
  const { t } = useTranslation();
  const end = draftText(draft.end).split('\n').slice(-6).join('\n');
  const view = toolView(draft.name, undefined);
  return (
    <div className="tool">
      <div className="tool__header tool__header--draft">
        <span className="tool__icon"><ToolKindIcon kind={view.kind} size={14} /></span>
        <span className={`tool__name${view.kind ? ' tool__name--known' : ''}`} title={draft.name}>{view.label}</span>
        <span className="tool__args">{draftText(draft.start).slice(0, 80)}</span>
        <span className="tool__status">
          {t('chat.callSize', { size: draft.chars.toLocaleString(dateLocale()) })}
          <SpinnerIcon className="tool__spinner" size={14} />
        </span>
      </div>
      {end && <pre className="tool__draft">{end}</pre>}
    </div>
  );
}

/** A call that made or touched a canvas: the way back to it. */
function CanvasCard({ call, canvases, onOpen }: { call: CanvasCall; canvases: CanvasSummary[]; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const canvas = canvases.find((c) => c.id === call.id);
  const running = call.id === null;
  const step = call.step && canvas?.steps?.find((s) => s.id === call.step!.id);
  // One short line: there is one for each change while the agent works.
  if (canvas && step) {
    return (
      <button className="canvas-step" onClick={() => onOpen(canvas.id)} title={t('canvas.openTab')}>
        <StepMark status={call.step!.status} size={14} />
        <span className="canvas-step__title"><MarkdownText content={step.title} inline /></span>
      </button>
    );
  }
  const state = running
    ? null
    : !canvas
      ? t('canvas.gone')
      : canvas.approval === 'waiting'
        ? t('canvas.waiting')
        : canvas.approval === 'discarded'
          ? t('canvas.discarded')
          : canvas.steps
            ? t('canvas.stepsOver', { done: stepsOver(canvas), count: canvas.steps.length })
            : t(`canvas.did.${call.action}`);
  return (
    <button className="canvas-card" disabled={!canvas} onClick={() => canvas && onOpen(canvas.id)} title={canvas ? t('canvas.openTab') : undefined}>
      {running ? <SpinnerIcon className="tool__spinner" size={15} /> : <CanvasIcon size={15} />}
      <span className="canvas-card__name">{canvas?.name ?? (call.name || t('canvas.title'))}</span>
      {state && <span className="canvas-card__state">{state}</span>}
    </button>
  );
}

/** A call that started a task or wrote to it: how the task is going now. */
function TaskCard({ call, cards }: { call: TaskCall; cards: TaskCards }) {
  const { t } = useTranslation();
  const running = call.id === null;
  const task = taskNow(call, cards);
  const steps = task?.mark === 'working' && task.steps > 0 && t('chat.taskSteps', { done: task.stepsDone, count: task.steps });
  const state = task ? [t(`tasks.status.${task.status}`), steps || task.reason, task.merged && t('taskCard.merged', { into: task.merged }), task.pull && t('taskCard.pull')].filter(Boolean).join(' · ') : t('taskCard.gone');
  const card = (
    <button className="canvas-card task-card" disabled={!task} title={task ? t('taskCard.open') : undefined} onClick={() => cards.open(call.id!)}>
      {running ? <SpinnerIcon className="tool__spinner" size={15} /> : task?.mark ? <Mark mark={task.mark} /> : <TaskIcon size={15} />}
      <span className="task-card__text">
        <span className="canvas-card__name">{task?.title ?? (call.title || t('taskCard.task'))}</span>
        {!running && <span className="canvas-card__state task-card__state" title={task?.reason}>{state}</span>}
      </span>
      {!running && call.action !== 'start' && !(call.action === 'merge' && task?.merged) && <span className="canvas-card__state">{t(`taskCard.did.${call.action}`)}</span>}
    </button>
  );
  if (call.action !== 'merge' || !call.id || task?.status !== 'done' || task.merged) return card;
  return (
    <div className="task-merge">
      {card}
      <TaskMerge of={`/api/tasks/${encodeURIComponent(call.id)}`} />
      <TaskRequest of={`/api/tasks/${encodeURIComponent(call.id)}`} request={task.request} />
    </div>
  );
}

// A closed <details> still mounts its children in React; tool results are the
// biggest strings in a long conversation, so keep them out of the DOM (and out
// of the markdown parser) until the user actually opens the block.
const ToolBlock = memo(function ToolBlock({ item, onOpenFile, filesDir }: { item: Extract<ChatItem, { kind: 'tool' }> } & Pick<MessageListProps, 'onOpenFile' | 'filesDir'>) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const view = toolView(item.name, item.args);
  const file = onOpenFile && filesDir ? toolFile(item.name, item.args) : null;
  const path = file && pathInFolder(file.path, filesDir!);
  const summary = view.summary;
  const fullArgs = prettyArgs(item.args);
  return (
    <details className="tool" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="tool__header">
        <span className="tool__icon"><ToolKindIcon kind={view.kind} size={14} /></span>
        <span className={`tool__name${view.kind ? ' tool__name--known' : ''}`} title={item.name}>{view.label}</span>
        {summary && <span className="tool__args">{summary}</span>}
        {item.supervised && (
          <span className="tool__supervised" title={item.supervised.map((s) => s.reason).filter(Boolean).join('\n')}>
            <SupervisorIcon size={12} /> {t('supervisor.approved')}
          </span>
        )}
        {path && (
          <button
            className="tool__open"
            title={t('code.openFile', { name: path })}
            aria-label={t('code.openFile', { name: path })}
            onClick={(e) => {
              e.preventDefault();
              onOpenFile!(path, { line: file!.line, text: file!.text });
            }}
          >
            <CodeIcon size={13} />
          </button>
        )}
        <span className="tool__status">
          {item.result === null ? (
            <SpinnerIcon className="tool__spinner" size={14} />
          ) : item.result === '' ? null : (
            resultMetric(item.result)
          )}
        </span>
        <span className="tool__chevron"></span>
      </summary>
      {open && (
        <div className="tool__body">
          {view.kind && <code className="tool__raw-name">{item.name}</code>}
          {fullArgs && <pre className="tool__args-full">{fullArgs}</pre>}
          {item.supervised?.map((s, i) => (
            <p key={i} className="tool__supervised-reason">
              {t('supervisor.approvedWhy', { tool: s.tool, reason: s.reason || t('supervisor.noReason') })}
            </p>
          ))}
          {/* ponytail: '' result = no stored result (autonomous task tool calls); render args only */}
          {item.result !== null && item.result !== '' && (
            <div className="tool__result">
              <span className="tool__arrow"><ResultArrowIcon size={13} /></span>
              <div className="tool__result-content">
                <MarkdownText content={item.result} />
              </div>
            </div>
          )}
        </div>
      )}
    </details>
  );
});

// Controlled from the summary's click, not from `onToggle`, which also fires when
// a block is drawn open: only the user's own toggle may change the default.
function ThinkingBlock({ item }: { item: Extract<ChatItem, { kind: 'thinking' }> }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(thinkingOpenByDefault);
  return (
    <details className="thinking" open={open}>
      <summary
        className="thinking__header"
        onClick={(e) => {
          e.preventDefault();
          setOpen(!open);
          rememberThinking(!open);
        }}
      >
        <span className="thinking__icon"><ThinkingIcon size={14} /></span>
        <span className="thinking__title">{t('chat.thinkingTitle')}</span>
        <span className="thinking__chevron"></span>
      </summary>
      {open && (
        <div className="thinking__content">
          {/* cache=false: thinking items stream via append-thinking (one
              growing-prefix key per SSE delta), so caching them would evict
              the settled conversation — same failure mode as streaming
              assistant bubbles. A settled thinking item is not re-parsed
              anyway because Item is memoized. */}
          <MarkdownText content={item.text} cache={false} />
        </div>
      )}
    </details>
  );
}

// Compact left-aligned "chip" rendering of a tool call for the task log, where
// results are not persisted so a full-width block per call is pure noise. The
// full args live in a hover/focus PREVIEW and a click-to-PIN popover that must
// escape `.messages`' overflow clip (overflow-y:auto forces overflow-x to auto,
// clipping both axes), so it is position:fixed and anchored to the chip's
// measured rect via popoverPosition().
const ToolBubble = memo(function ToolBubble({ item }: { item: Extract<ChatItem, { kind: 'tool' }> }) {
  const chipRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [hovering, setHovering] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [rect, setRect] = useState<DOMRect | null>(null);

  useTranslation();
  const view = toolView(item.name, item.args);
  const summary = view.summary;
  const fullArgs = prettyArgs(item.args);
  const hasResult = item.result !== null && item.result !== '';
  const hasDetail = Boolean(fullArgs) || hasResult;
  const open = hasDetail && (hovering || pinned);

  // Keep the fixed popover glued while open: re-measure the chip on scroll
  // (capture phase, so it catches the inner .messages scroller) and on resize.
  useEffect(() => {
    if (!open) return;
    const measure = () => {
      if (chipRef.current) setRect(chipRef.current.getBoundingClientRect());
    };
    measure();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinned(false);
        setHovering(false);
      }
    };
    window.addEventListener('scroll', measure, true);
    window.addEventListener('resize', measure);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('scroll', measure, true);
      window.removeEventListener('resize', measure);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Dismiss a pinned popover on an outside click.
  useEffect(() => {
    if (!pinned) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (chipRef.current?.contains(t) || popoverRef.current?.contains(t)) return;
      setPinned(false);
    };
    document.addEventListener('mousedown', onDown, true);
    return () => document.removeEventListener('mousedown', onDown, true);
  }, [pinned]);

  const pos = open && rect ? popoverPosition(rect, window.innerWidth, window.innerHeight) : null;

  return (
    <div className="tool-bubble-wrap">
      <div
        ref={chipRef}
        className={`tool-bubble${open ? ' tool-bubble--open' : ''}`}
        tabIndex={hasDetail ? 0 : -1}
        role={hasDetail ? 'button' : undefined}
        aria-expanded={hasDetail ? open : undefined}
        onMouseEnter={() => setHovering(true)}
        onMouseLeave={() => setHovering(false)}
        onFocus={() => setHovering(true)}
        onBlur={() => setHovering(false)}
        onClick={() => hasDetail && setPinned((p) => !p)}
        onKeyDown={(e) => {
          if (hasDetail && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            setPinned((p) => !p);
          }
        }}
      >
        <span className="tool-bubble__icon"><ToolKindIcon kind={view.kind} size={12} /></span>
        <span className={`tool-bubble__name${view.kind ? ' tool-bubble__name--known' : ''}`} title={item.name}>{view.label}</span>
        {summary && <span className="tool-bubble__summary">{summary}</span>}
        <span className="tool-bubble__status">
          {item.result === null ? (
            <SpinnerIcon className="tool__spinner" size={12} />
          ) : hasResult ? (
            resultMetric(item.result as string)
          ) : null}
        </span>
      </div>
      {pos && (
        <div
          ref={popoverRef}
          className={`tool-bubble__popover${pinned ? ' tool-bubble__popover--pinned' : ''}`}
          role="tooltip"
          style={{
            position: 'fixed',
            left: pos.left,
            top: pos.top,
            bottom: pos.bottom,
            maxWidth: pos.maxWidth,
            pointerEvents: pinned ? 'auto' : 'none',
          }}
        >
          {view.kind && <code className="tool__raw-name">{item.name}</code>}
          {fullArgs && <pre className="tool-bubble__args">{fullArgs}</pre>}
          {hasResult && (
            <div className="tool-bubble__result">
              <MarkdownText content={item.result as string} />
            </div>
          )}
        </div>
      )}
    </div>
  );
});

/** One task cycle in the task timeline: who ran, how it ended, when. Running
 *  cycles pulse; clicking (or Enter) opens the cycle's session. */
const CycleCard = memo(function CycleCard({ item, onOpen }: { item: CycleItem; onOpen?: (item: CycleItem) => void }) {
  const running = item.outcome === 'running';
  const created = new Date(item.createdAt);
  const time = Number.isNaN(created.getTime()) ? '' : created.toLocaleTimeString(dateLocale());
  const open = onOpen ? () => onOpen(item) : undefined;
  return (
    <div
      className={`cycle-card${open ? ' cycle-card--clickable' : ''}${running ? ' cycle-card--running' : ''}`}
      role={open ? 'button' : undefined}
      tabIndex={open ? 0 : undefined}
      onClick={open}
      onKeyDown={
        open
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                open();
              }
            }
          : undefined
      }
    >
      <span className={`agent-status-dot agent-status-dot--active${running ? ' agent-status-dot--pulsing' : ''}`} />
      <span className="cycle-card__role">{cycleRoleLabel(item.role)}</span>
      {item.label && <span className="cycle-card__label">{item.label}</span>}
      <span className="cycle-card__outcome">{cycleOutcomeLabel(item.outcome)}</span>
      {time && <span className="cycle-card__time">{time}</span>}
    </div>
  );
});

/** Role pill, the model that wrote the message, plus the message time, revealed on hover/focus (see .bubble__time). */
function BubbleHead({ role, model, createdAt }: { role: string; model?: string; createdAt?: string }) {
  const time = shortTime(createdAt);
  return (
    <div className="bubble__head">
      <div className="bubble__role">{role}</div>
      {model && <span className="bubble__model">{model}</span>}
      {time && (
        <time className="bubble__time" dateTime={createdAt} title={fullDateTime(createdAt)}>
          {time}
        </time>
      )}
    </div>
  );
}

const Item = memo(function Item({
  item,
  sessionId,
  compact,
  agentName,
  onOpenCycle,
  canvases,
  onOpenCanvas,
  onOpenFile,
  filesDir,
  taskCards,
}: {
  item: ChatItem;
  agentName?: string;
  sessionId: string | null;
  compact: boolean;
  onOpenCycle?: (item: CycleItem) => void;
  canvases?: CanvasSummary[];
  onOpenCanvas?: (id: string) => void;
  onOpenFile?: MessageListProps['onOpenFile'];
  filesDir?: string;
  taskCards?: TaskCards;
}) {
  const { t } = useTranslation();
  switch (item.kind) {
    case 'user':
      return (
        <div className="bubble bubble--user">
          <BubbleHead role={t('chat.roleUser')} createdAt={item.createdAt} />
          <div className="bubble__text">
            <MarkdownText content={item.text} />
            {item.attachments && item.attachments.length > 0 && (
              <div className="bubble__attachments">
                {item.attachments.map((att, idx) => {
                  const isImage = att.mime.startsWith('image/');
                  const imgSrc = att.base64
                    ? `data:${att.mime};base64,${att.base64}`
                    : sessionId
                    ? `/api/attachments/${sessionId}/${att.id}`
                    : null;

                  if (isImage && imgSrc) {
                    return (
                      <AttachedImage key={idx} src={imgSrc} name={att.name || t('chat.image')} />
                    );
                  }

                  const docHref = sessionId ? `/api/attachments/${sessionId}/${att.id}` : '#';
                  return (
                    <a
                      key={idx}
                      href={docHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="bubble__attachment"
                      title={att.name || att.id}
                      onClick={(e) => {
                        if (!sessionId) e.preventDefault();
                      }}
                    >
                      <span className="composer__attachment-icon"><DocIcon size={13} /></span>
                      <span className="composer__attachment-name">{att.name || att.id}</span>
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      );
    case 'assistant':
      return (
        <div className="bubble bubble--assistant">
          <BubbleHead role={item.label || agentName || t('chat.roleAssistant')} model={item.model} createdAt={item.createdAt} />
          <div className="bubble__text">
            <MarkdownText content={item.text} cache={!item.streaming} />
            {item.streaming && <span className="bubble__caret">▌</span>}
          </div>
        </div>
      );
    case 'thinking':
      return <ThinkingBlock item={item} />;
    case 'tool': {
      const call = canvases && onOpenCanvas ? canvasCall(item) : null;
      if (call) return <CanvasCard call={call} canvases={canvases!} onOpen={onOpenCanvas!} />;
      const ofTask = taskCards ? taskCall(item) : null;
      if (ofTask) return <TaskCard call={ofTask} cards={taskCards!} />;
      return compact ? <ToolBubble item={item} /> : <ToolBlock item={item} onOpenFile={onOpenFile} filesDir={filesDir} />;
    }
    case 'compaction':
      return <CompactionLine item={item} />;
    case 'notice':
      return (
        <div className={`notice${item.variant === 'block' ? ' notice--block' : ''}`} title={fullDateTime(item.createdAt) || undefined}>
          {item.variant === 'block' ? <WarningIcon size={12} /> : <SettingsIcon size={12} />}
          <MarkdownText content={item.text} />
        </div>
      );
    case 'cycle':
      return <CycleCard item={item} onOpen={onOpenCycle} />;
  }
});
