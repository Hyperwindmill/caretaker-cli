import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentSummary, ChatFolder, SessionSummary } from './bridge.js';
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
  UnpinIcon,
} from './icons.js';
import { groupByFolder, groupSessions } from './session_groups.js';

/** A project, a plain folder, or none. */
export function FolderKindIcon({ folder, size }: { folder: ChatFolder; size: number }) {
  const Icon = folder.project ? ProjectsIcon : folder.key ? FolderIcon : NoFolderIcon;
  return <Icon size={size} />;
}

export interface SidebarActions {
  open: (session: SessionSummary) => void;
  /** Without a directory, the one in use. */
  create: (dir?: string) => void;
  remove: (session: SessionSummary) => void;
  pin: (session: SessionSummary) => void;
  toggle: (group: string) => void;
  filter: (agentId: string) => void;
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
  actions: SidebarActions;
}) {
  const { t } = useTranslation();
  const now = new Date();
  const shown = agentFilter ? sessions.filter((s) => s.agentId === agentFilter) : sessions;
  const isPinned = (s: SessionSummary) => pinned.includes(`${s.agentId}/${s.id}`);
  const pinnedOnes = shown.filter(isPinned);

  const items = (list: SessionSummary[]) =>
    list.map((session) => {
      const agent = agentFilter ? undefined : agents.find((a) => a.id === session.agentId)?.name;
      return (
        <div
          key={`${session.agentId}/${session.id}`}
          className={`app__sidebar-session-item ${selectedId === session.id ? 'app__sidebar-session-item--active' : ''}`}
          onClick={() => actions.open(session)}
        >
          <span className="app__sidebar-session-title" title={session.title}>{session.title}</span>
          {agent && <span className="app__sidebar-session-agent" title={agent}>{agent}</span>}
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
    });

  const dates = (list: SessionSummary[]) =>
    groupSessions(list, () => false, now).map((group) => {
      const closed = collapsed.includes(group.id);
      return (
        <div key={group.id}>
          <button className="app__sidebar-session-group" aria-expanded={!closed} onClick={() => actions.toggle(group.id)}>
            {closed ? <ChevronRightIcon size={12} /> : <ChevronDownIcon size={12} />}
            <span>{t(`sessionGroups.${group.id}`)}</span>
            {closed && <span className="app__sidebar-session-group-count">{group.sessions.length}</span>}
          </button>
          {!closed && items(group.sessions)}
        </div>
      );
    });

  const pinnedClosed = collapsed.includes('pinned');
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
            <AgentIcon size={14} />
            <select aria-label={t('chat.filterByAgent')} value={agentFilter} onChange={(e) => actions.filter(e.target.value)}>
              <option value="">{t('chat.allAgents')}</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </label>
          <div className="app__sidebar-sessions-list">
            {shown.length === 0 && <div className="app__sidebar-empty-text">{t('chat.noConversations')}</div>}
            {pinnedOnes.length > 0 && (
              <section>
                <div className="app__sidebar-folder">
                  <button className="app__sidebar-folder-toggle" aria-expanded={!pinnedClosed} onClick={() => actions.toggle('pinned')}>
                    {pinnedClosed ? <ChevronRightIcon size={14} /> : <ChevronDownIcon size={14} />}
                    <span className="app__sidebar-folder-name">{t('sessionGroups.pinned')}</span>
                    {pinnedClosed && <span className="app__sidebar-session-group-count">{pinnedOnes.length}</span>}
                  </button>
                </div>
                {!pinnedClosed && items(pinnedOnes)}
              </section>
            )}
            {groupByFolder(shown.filter((s) => !isPinned(s)), folders).map(({ folder, sessions: list }) => {
              const id = `folder:${folder.key}`;
              const closed = collapsed.includes(id);
              const name = folder.key ? folder.name : t('chat.noFolder');
              return (
                <section key={id}>
                  <div className={`app__sidebar-folder ${folder.missing ? 'app__sidebar-folder--missing' : ''}`}>
                    <button
                      className="app__sidebar-folder-toggle"
                      aria-expanded={!closed}
                      title={folder.missing ? t('chat.folderMissing', { path: folder.path }) : folder.path || undefined}
                      onClick={() => actions.toggle(id)}
                    >
                      {closed ? <ChevronRightIcon size={14} /> : <ChevronDownIcon size={14} />}
                      <FolderKindIcon folder={folder} size={14} />
                      <span className="app__sidebar-folder-name">{name}</span>
                      {closed && <span className="app__sidebar-session-group-count">{list.length}</span>}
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
          </div>
        </div>
      </div>
    </aside>
  );
});
