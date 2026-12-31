import { memo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentSummary, ChatFolder, ChatMark, ChatMatch, SessionSummary } from './bridge.js';
import {
  AddIcon,
  AgentIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  DeleteIcon,
  FolderIcon,
  NoFolderIcon,
  PinIcon,
  ProjectsIcon,
  RegisterFolderIcon,
  SearchIcon,
  SpinnerIcon,
  UnpinIcon,
  ViewOptionsIcon,
} from './icons.js';
import { pressingMark } from './chat_marks.js';
import { folderOf, groupByFolder, groupSessions, searchSessions, type FolderOrder, type SessionGroup } from './session_groups.js';
import { useDismiss } from './use_dismiss.js';
import { useMessageSearch } from './use_message_search.js';

/** A project, a plain folder, or none. */
export function FolderKindIcon({ folder, size }: { folder: ChatFolder; size: number }) {
  const Icon = folder.project ? ProjectsIcon : folder.key ? FolderIcon : NoFolderIcon;
  return <Icon size={size} />;
}

function Mark({ mark }: { mark: ChatMark | undefined }) {
  const { t } = useTranslation();
  if (!mark) return null;
  const label = t(`chat.marks.${mark}`);
  return (
    <span className={`app__sidebar-mark app__sidebar-mark--${mark}`} role="img" aria-label={label} title={label}>
      {mark === 'working' && <SpinnerIcon className="tool__spinner" size={13} />}
      {mark === 'confirm' && '!'}
    </span>
  );
}

/** How the list is arranged, kept in ui-state.json. */
export interface ChatView {
  byProject: boolean;
  order: FolderOrder;
}

export interface SidebarActions {
  /** With a match, at that message. */
  open: (session: SessionSummary, match?: ChatMatch) => void;
  /** Without a directory, the one in use. */
  create: (dir?: string) => void;
  remove: (session: SessionSummary) => void;
  pin: (session: SessionSummary) => void;
  toggle: (group: string) => void;
  filter: (agentId: string) => void;
  arrange: (view: ChatView) => void;
  register: (dir: string) => void;
}

/** The conversations of the web GUI, by project or folder. Memoized: `App` renders
 *  at every key and every streamed piece, so keep the props reference-stable. */
export const ChatSidebar = memo(function ChatSidebar({
  agents,
  sessions,
  folders,
  selectedId,
  agentFilter,
  collapsed,
  pinned,
  marks,
  view,
  actions,
}: {
  agents: AgentSummary[];
  sessions: SessionSummary[];
  folders: ChatFolder[];
  selectedId: string | null;
  /** '' = every agent. */
  agentFilter: string;
  collapsed: string[];
  /** `<agentId>/<sessionId>` */
  pinned: string[];
  /** By session id. */
  marks: Record<string, ChatMark>;
  view: ChatView;
  actions: SidebarActions;
}) {
  const { t } = useTranslation();
  const now = new Date();
  const [query, setQuery] = useState('');
  const searching = query.trim() !== '';
  const folderBySession = (s: SessionSummary) => folders.find((f) => f.key === (s.folder ?? '')) ?? folderOf(s.dir ?? '', []);
  const nameOf = (folder: ChatFolder) => (folder.key ? folder.name : t('chat.noFolder'));
  const shown = searchSessions(
    agentFilter ? sessions.filter((s) => s.agentId === agentFilter) : sessions,
    (s) => nameOf(folderBySession(s)),
    query,
  );
  const said = useMessageSearch(query, agentFilter);
  const inMessages = said.matches.flatMap((match) => {
    const session = sessions.find((s) => s.id === match.id && s.agentId === match.agentId);
    return session && !shown.includes(session) ? [{ session, match }] : [];
  });
  // A search looks inside the closed groups too, and leaves them as they were.
  const isClosed = (group: string) => !searching && collapsed.includes(group);
  const toggle = (group: string) => {
    if (!searching) actions.toggle(group);
  };
  const isPinned = (s: SessionSummary) => pinned.includes(`${s.agentId}/${s.id}`);
  const pinnedOnes = shown.filter(isPinned);

  const items = (list: SessionSummary[], withFolder: boolean) => list.map((session) => item(session, withFolder));
  const item = (session: SessionSummary, withFolder: boolean, match?: ChatMatch) => {
    const folder = withFolder ? folderBySession(session) : undefined;
    const agent = agentFilter ? undefined : agents.find((a) => a.id === session.agentId)?.name;
    return (
      <div
        key={`${session.agentId}/${session.id}`}
        className={[
          'app__sidebar-session-item',
          selectedId === session.id && 'app__sidebar-session-item--active',
          ['unread', 'failed'].includes(marks[session.id]) && 'app__sidebar-session-item--unread',
        ].filter(Boolean).join(' ')}
        onClick={() => actions.open(session, match)}
      >
        <span className="app__sidebar-session-text">
          <span className="app__sidebar-session-title" title={session.title}>{session.title}</span>
          {folder && (
            <span
              className={`app__sidebar-session-folder ${folder.missing ? 'app__sidebar-session-folder--missing' : ''}`}
              title={folder.missing ? t('chat.folderMissing', { path: folder.path }) : session.dir || undefined}
            >
              <FolderKindIcon folder={folder} size={11} />
              <span>{nameOf(folder)}</span>
            </span>
          )}
          {match && (
            <span className="app__sidebar-session-match">
              {match.before}
              <mark>{match.hit}</mark>
              {match.after}
            </span>
          )}
        </span>
        {agent && <span className="app__sidebar-session-agent" title={agent}>{agent}</span>}
        <Mark mark={marks[session.id]} />
        <button
          className="app__sidebar-session-pin"
          title={isPinned(session) ? t('chat.unpin') : t('chat.pin')}
          onClick={(e) => {
            e.stopPropagation();
            actions.pin(session);
          }}
        >
          {isPinned(session) ? <UnpinIcon size={12} /> : <PinIcon size={12} />}
        </button>
        <button
          className="app__sidebar-session-delete"
          title={t('chat.deleteConversation')}
          onClick={(e) => {
            e.stopPropagation();
            actions.remove(session);
          }}
        >
          <DeleteIcon size={12} />
        </button>
      </div>
    );
  };

  const dates = (list: SessionSummary[]) =>
    groupSessions(list, () => false, now).map((group) => {
      const closed = isClosed(group.id);
      return (
        <div key={group.id}>
          <button className="app__sidebar-session-group" aria-expanded={!closed} onClick={() => toggle(group.id)}>
            {closed ? <ChevronRightIcon size={12} /> : <ChevronDownIcon size={12} />}
            <span>{t(`sessionGroups.${group.id}`)}</span>
            {closed && <span className="app__sidebar-session-group-count">{group.sessions.length}</span>}
            {closed && <Mark mark={pressingMark(group.sessions, marks)} />}
          </button>
          {!closed && items(group.sessions, false)}
        </div>
      );
    });

  /** A group of the first level that is not a folder: its chats say theirs. */
  const flat = (id: SessionGroup['id'], list: SessionSummary[]) => {
    const closed = isClosed(id);
    return (
      <section key={id}>
        <div className="app__sidebar-folder">
          <button className="app__sidebar-folder-toggle" aria-expanded={!closed} onClick={() => toggle(id)}>
            {closed ? <ChevronRightIcon size={14} /> : <ChevronDownIcon size={14} />}
            <span className="app__sidebar-folder-name">{t(`sessionGroups.${id}`)}</span>
            {closed && <span className="app__sidebar-session-group-count">{list.length}</span>}
            {closed && <Mark mark={pressingMark(list, marks)} />}
          </button>
        </div>
        {!closed && items(list, true)}
      </section>
    );
  };

  const rest = shown.filter((s) => !isPinned(s));
  return (
    <aside className="app__sidebar">
      <div className="app__sidebar-content">
        <div className="app__sidebar-section">
          <div className="app__sidebar-section-header">
            <span className="app__sidebar-section-title">{t('chat.conversations')}</span>
            <button
              className="app__sidebar-new-chat-btn"
              onClick={() => actions.create()}
              disabled={agents.length === 0}
              title={t('chat.newChat')}
            >
              {t('chat.new')}
            </button>
          </div>
          <label className="app__sidebar-filter">
            <SearchIcon size={14} />
            <input
              type="search"
              placeholder={t('chat.search')}
              aria-label={t('chat.search')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
            />
          </label>
          <div className="app__sidebar-filters">
            <label className="app__sidebar-filter">
              <AgentIcon size={14} />
              <select aria-label={t('chat.filterByAgent')} value={agentFilter} onChange={(e) => actions.filter(e.target.value)}>
                <option value="">{t('chat.allAgents')}</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </label>
            <ViewOptions view={view} onChange={actions.arrange} />
          </div>
          <div className="app__sidebar-sessions-list">
            {shown.length === 0 && inMessages.length === 0 && !said.waiting && (
              <div className="app__sidebar-empty-text">{t(searching ? 'chat.noResults' : 'chat.noConversations')}</div>
            )}
            {pinnedOnes.length > 0 && flat('pinned', pinnedOnes)}
            {!view.byProject && groupSessions(rest, () => false, now).map((g) => flat(g.id, g.sessions))}
            {view.byProject && groupByFolder(rest, folders, view.order).map(({ folder, sessions: list }) => {
              const id = `folder:${folder.key}`;
              const closed = isClosed(id);
              const name = nameOf(folder);
              return (
                <section key={id}>
                  <div className={`app__sidebar-folder ${folder.missing ? 'app__sidebar-folder--missing' : ''}`}>
                    <button
                      className="app__sidebar-folder-toggle"
                      aria-expanded={!closed}
                      title={folder.missing ? t('chat.folderMissing', { path: folder.path }) : folder.path || undefined}
                      onClick={() => toggle(id)}
                    >
                      {closed ? <ChevronRightIcon size={14} /> : <ChevronDownIcon size={14} />}
                      <FolderKindIcon folder={folder} size={14} />
                      <span className="app__sidebar-folder-name">{name}</span>
                      {closed && <span className="app__sidebar-session-group-count">{list.length}</span>}
                      {closed && <Mark mark={pressingMark(list, marks)} />}
                    </button>
                    {!folder.missing && (
                      <>
                        {folder.key && !folder.project && (
                          <button
                            className="app__sidebar-folder-btn"
                            title={t('chat.registerProject')}
                            onClick={() => actions.register(folder.path)}
                          >
                            <RegisterFolderIcon size={13} />
                          </button>
                        )}
                        <button
                          className="app__sidebar-folder-btn"
                          title={t('chat.newChatIn', { folder: name })}
                          onClick={() => actions.create(folder.path)}
                        >
                          <AddIcon size={13} />
                        </button>
                      </>
                    )}
                  </div>
                  {!closed && <div className="app__sidebar-folder-body">{dates(list)}</div>}
                </section>
              );
            })}
            {searching && (inMessages.length > 0 || said.waiting) && (
              <section>
                <div className="app__sidebar-in-messages">
                  {t('chat.inMessages')}
                  {said.waiting && <SpinnerIcon className="tool__spinner" size={12} />}
                </div>
                {inMessages.map(({ session, match }) => item(session, true, match))}
                {said.more && <div className="app__sidebar-empty-text">{t('chat.moreMatches')}</div>}
              </section>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
});

function ViewOptions({ view, onChange }: { view: ChatView; onChange: (view: ChatView) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useDismiss(root, open, () => setOpen(false));
  return (
    <div ref={root}>
      <button
        type="button"
        className="app__sidebar-view-btn"
        title={t('chat.viewOptions')}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <ViewOptionsIcon size={14} />
      </button>
      {open && (
        <div className="app__sidebar-view-menu">
          <label>
            <input type="checkbox" checked={view.byProject} onChange={(e) => onChange({ ...view, byProject: e.target.checked })} />
            {t('chat.groupByProject')}
          </label>
          <fieldset disabled={!view.byProject}>
            <legend>{t('chat.projectOrder')}</legend>
            {(['recent', 'name'] as const).map((order) => (
              <label key={order}>
                <input
                  type="radio"
                  name="chat-project-order"
                  checked={view.order === order}
                  onChange={() => onChange({ ...view, order })}
                />
                {t(`chat.projectOrders.${order}`)}
              </label>
            ))}
          </fieldset>
        </div>
      )}
    </div>
  );
}
