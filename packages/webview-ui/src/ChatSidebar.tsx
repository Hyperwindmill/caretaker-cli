import { memo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentSummary, ChatFolder, ChatMark, ChatMatch, OpenTask, SessionSummary } from './bridge.js';
import {
  AddIcon,
  AgentIcon,
  ArchiveIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  DeleteIcon,
  FolderIcon,
  GitIcon,
  NoFolderIcon,
  PinIcon,
  ProjectsIcon,
  RegisterFolderIcon,
  RestoreIcon,
  SearchIcon,
  SpinnerIcon,
  TaskIcon,
  UnpinIcon,
  ViewOptionsIcon,
} from './icons.js';
import { pressingMark } from './chat_marks.js';
import { folderOf, groupByFolder, groupSessions, searchSessions, searchTasks, taskFolder, type FolderOrder, type SessionGroup } from './session_groups.js';
import { useDismiss } from './use_dismiss.js';
import { useMessageSearch } from './use_message_search.js';

/** A project, a plain folder, or none. */
export function FolderKindIcon({ folder, size }: { folder: ChatFolder; size: number }) {
  const Icon = folder.project ? ProjectsIcon : folder.key ? FolderIcon : NoFolderIcon;
  return <Icon size={size} />;
}

export function Mark({ mark }: { mark: ChatMark | undefined }) {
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

/** The most a folder shows before "show more". */
const MAX_TASKS = 5;

/** How the list is arranged, kept in ui-state.json. */
export interface ChatView {
  byProject: boolean;
  order: FolderOrder;
}

export interface SidebarActions {
  /** With a match, at that message. */
  open: (session: SessionSummary, match?: ChatMatch) => void;
  /** On the page of its project, not as a chat. */
  openTask: (task: Pick<OpenTask, 'id' | 'projectId'>) => void;
  /** Without a directory, the one in use. */
  create: (dir?: string) => void;
  remove: (session: SessionSummary) => void;
  pin: (session: SessionSummary) => void;
  archive: (session: SessionSummary, archived: boolean) => void;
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
  tasks,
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
  tasks: OpenTask[];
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
  const shownTasks = searchTasks(agentFilter ? tasks.filter((task) => task.agentId === agentFilter) : tasks, query);
  /** The groups of tasks shown whole. */
  const [whole, setWhole] = useState<string[]>([]);
  const said = useMessageSearch(query, agentFilter);
  const inMessages = said.matches.flatMap((match) => {
    const session = sessions.find((s) => s.id === match.id && s.agentId === match.agentId);
    return session && !shown.includes(session) ? [{ session, match }] : [];
  });
  // A search looks inside the closed groups too, and leaves them as they were.
  const [archiveOpen, setArchiveOpen] = useState(false);
  const isClosed = (group: string) => !searching && (group === 'archived' ? !archiveOpen : collapsed.includes(group));
  const toggle = (group: string) => {
    if (searching) return;
    // Always closed at the start, so there is nothing to remember.
    if (group === 'archived') setArchiveOpen(!archiveOpen);
    else actions.toggle(group);
  };
  const isPinned = (s: SessionSummary) => pinned.includes(`${s.agentId}/${s.id}`);
  const pinnedOnes = shown.filter(isPinned);
  const isArchived = (s: SessionSummary) => !!s.archived && !isPinned(s);
  const archivedOnes = shown.filter(isArchived);

  const items = (list: SessionSummary[], withFolder: boolean) => list.map((session) => item(session, withFolder));
  const item = (session: SessionSummary, withFolder: boolean, match?: ChatMatch) => {
    const folder = withFolder ? folderBySession(session) : undefined;
    const agent = agentFilter ? undefined : agents.find((a) => a.id === session.agentId)?.name;
    const worktree = session.worktree ?? session.leftWorktree;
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
          {session.worktree && (
            <span className="app__sidebar-session-folder" title={`${session.worktree.branch}\n${session.worktree.dir}`}>
              <GitIcon size={11} />
              <span>{session.worktree.branch.replace(/^caretaker\//, '')}</span>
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
        {!isArchived(session) && (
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
        )}
        {/* What a working agent writes would take it out again. */}
        {!isPinned(session) && !['working', 'confirm'].includes(marks[session.id]) && (
          <button
            className="app__sidebar-session-pin"
            title={[isArchived(session) ? t('chat.restore') : t('chat.archive'), worktree && t('chat.worktreeGoesToo', { branch: worktree.branch })].filter(Boolean).join('. ')}
            onClick={(e) => {
              e.stopPropagation();
              actions.archive(session, !isArchived(session));
            }}
          >
            {isArchived(session) ? <RestoreIcon size={12} /> : <ArchiveIcon size={12} />}
          </button>
        )}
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

  const taskItem = (task: OpenTask, withFolder: boolean) => {
    const status = t(`tasks.status.${task.status}`);
    const steps = task.mark === 'working' && task.steps > 0 && t('chat.taskSteps', { done: task.stepsDone, count: task.steps });
    const state = [status, steps || task.reason].filter(Boolean).join(' · ');
    const folder = taskFolder(task, folders);
    return (
      <button
        key={task.id}
        className={`app__sidebar-session-item app__sidebar-task ${task.mark === 'unread' ? 'app__sidebar-session-item--unread' : ''}`}
        onClick={() => actions.openTask(task)}
      >
        <TaskIcon size={14} />
        <span className="app__sidebar-session-text">
          <span className="app__sidebar-session-title" title={task.title}>{task.title}</span>
          <span className="app__sidebar-session-folder" title={task.reason ?? state}>
            {withFolder && <FolderKindIcon folder={folder} size={11} />}
            <span>{withFolder ? `${nameOf(folder)} · ${state}` : state}</span>
          </span>
        </span>
        <Mark mark={task.mark} />
      </button>
    );
  };
  /** `group`: the folder's, or '' for those of every project together. */
  const taskItems = (list: OpenTask[], group: string) => {
    const all = searching || whole.includes(group);
    return (
      <>
        {(all ? list : list.slice(0, MAX_TASKS)).map((task) => taskItem(task, group === ''))}
        {!all && list.length > MAX_TASKS && (
          <button className="app__sidebar-more-tasks" onClick={() => setWhole([...whole, group])}>
            {t('chat.moreTasks', { count: list.length - MAX_TASKS })}
          </button>
        )}
      </>
    );
  };

  const folderTasks = (list: OpenTask[], group: string) => {
    if (list.length === 0) return null;
    const closed = isClosed('tasks');
    return (
      <div>
        <button className="app__sidebar-session-group" aria-expanded={!closed} onClick={() => toggle('tasks')}>
          {closed ? <ChevronRightIcon size={12} /> : <ChevronDownIcon size={12} />}
          <span>{t('chat.tasks')}</span>
          {closed && <span className="app__sidebar-session-group-count">{list.length}</span>}
          {closed && <Mark mark={pressingMark([], marks, list)} />}
        </button>
        {!closed && taskItems(list, group)}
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

  /** A group of the first level that is not a folder: what is in it says its own. */
  const flat = (id: SessionGroup['id'] | 'tasks', list: SessionSummary[], ofTasks: OpenTask[] = []) => {
    const closed = isClosed(id);
    return (
      <section key={id}>
        <div className="app__sidebar-folder">
          <button className="app__sidebar-folder-toggle" aria-expanded={!closed} onClick={() => toggle(id)}>
            {closed ? <ChevronRightIcon size={14} /> : <ChevronDownIcon size={14} />}
            <span className="app__sidebar-folder-name">{id === 'tasks' ? t('chat.tasks') : t(`sessionGroups.${id}`)}</span>
            {closed && <span className="app__sidebar-session-group-count">{list.length + ofTasks.length}</span>}
            {closed && <Mark mark={pressingMark(list, marks, ofTasks)} />}
          </button>
        </div>
        {!closed && items(list, true)}
        {!closed && taskItems(ofTasks, '')}
      </section>
    );
  };

  const rest = shown.filter((s) => !isPinned(s) && !isArchived(s));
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
            {shown.length === 0 && shownTasks.length === 0 && inMessages.length === 0 && !said.waiting && (
              <div className="app__sidebar-empty-text">{t(searching ? 'chat.noResults' : 'chat.noConversations')}</div>
            )}
            {pinnedOnes.length > 0 && flat('pinned', pinnedOnes)}
            {!view.byProject && shownTasks.length > 0 && flat('tasks', [], shownTasks)}
            {!view.byProject && groupSessions(rest, () => false, now).map((g) => flat(g.id, g.sessions))}
            {view.byProject && groupByFolder(rest, folders, view.order, shownTasks).map(({ folder, sessions: list, tasks: ofFolder }) => {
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
                      {closed && <span className="app__sidebar-session-group-count">{list.length + ofFolder.length}</span>}
                      {closed && <Mark mark={pressingMark(list, marks, ofFolder)} />}
                    </button>
                    {!folder.missing && (folder.path || !folder.project) && (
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
                  {!closed && <div className="app__sidebar-folder-body">{folderTasks(ofFolder, id)}{dates(list)}</div>}
                </section>
              );
            })}
            {archivedOnes.length > 0 && flat('archived', archivedOnes)}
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
