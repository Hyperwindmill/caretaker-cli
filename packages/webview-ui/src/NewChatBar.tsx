import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentSummary, ChatFolder } from './bridge.js';
import { WorktreeChoice } from './ChatBranch.js';
import { FolderKindIcon } from './ChatSidebar.js';
import { FolderDialog } from './FolderPicker.js';
import { AgentIcon, ChevronDownIcon, ContainerIcon, TaskIcon } from './icons.js';
import { dirLabel, folderOf } from './session_groups.js';
import { useDismiss } from './use_dismiss.js';

/** Where a new conversation works, with whom, whether the agent works itself or
 *  coordinates tasks (in a project only), and whether in a worktree. Folder and agent are fixed once it starts. */
export function NewChatBar({
  agents,
  folders,
  agentId,
  dir,
  coordinator,
  worktree,
  onAgent,
  onDir,
  onCoordinator,
  onWorktree,
}: {
  agents: AgentSummary[];
  folders: ChatFolder[];
  agentId: string;
  dir: string;
  coordinator: boolean;
  worktree: boolean;
  onAgent: (agentId: string) => void;
  onDir: (dir: string) => void;
  onCoordinator: (on: boolean) => void;
  onWorktree: (on: boolean) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useDismiss(root, open, () => setOpen(false));

  const pick = (path: string) => {
    setOpen(false);
    onDir(path);
  };
  const own = agents.find((a) => a.id === agentId)?.workingDir ?? '';
  const usable = folders.filter((f) => !f.missing);
  const sections = [
    { label: t('chat.folderProjects'), list: usable.filter((f) => f.project) },
    { label: t('chat.folderUsed'), list: usable.filter((f) => !f.project && f.key) },
    {
      label: t('chat.folderOwn'),
      list: usable.some((f) => f.key && f.path === own) ? [] : [own ? { ...folderOf(own, []), key: own } : { key: '', name: '', path: '' }],
    },
  ].filter((s) => s.list.length > 0);

  return (
    <div className="new-chat-bar">
      <div className="new-chat-bar__folder" ref={root}>
        <button
          type="button"
          className="new-chat-bar__btn"
          aria-haspopup="menu"
          aria-expanded={open}
          title={dir || t('chat.folder')}
          onClick={() => setOpen(!open)}
        >
          <FolderKindIcon folder={folderOf(dir, folders)} size={14} />
          <span>{dir ? dirLabel(dir, folders) : t('chat.noFolder')}</span>
          <ChevronDownIcon size={12} />
        </button>
        {open && (
          <div className="new-chat-bar__menu" role="menu">
            {sections.map(({ label, list }) => (
              <div key={label}>
                <div className="new-chat-bar__label">{label}</div>
                {list.map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    role="menuitem"
                    className={`new-chat-bar__item ${f.path === dir ? 'new-chat-bar__item--active' : ''}`}
                    onClick={() => pick(f.path)}
                  >
                    <FolderKindIcon folder={f} size={14} />
                    <span className="new-chat-bar__name">{f.key ? f.name : t('chat.noFolder')}</span>
                    <span className="new-chat-bar__path" title={f.path}>{f.path}</span>
                  </button>
                ))}
              </div>
            ))}
            <button
              type="button"
              role="menuitem"
              className="new-chat-bar__item new-chat-bar__item--browse"
              onClick={() => {
                setOpen(false);
                setBrowsing(true);
              }}
            >
              {t('chat.folderOther')}
            </button>
          </div>
        )}
      </div>
      <label className="new-chat-bar__btn">
        <AgentIcon size={14} />
        <select aria-label={t('chat.agent')} value={agentId} onChange={(e) => onAgent(e.target.value)}>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </select>
      </label>
      {folderOf(dir, folders).project && (
        <ModeSelect
          className={`new-chat-bar__btn ${coordinator ? 'new-chat-bar__btn--on' : ''}`}
          iconSize={14}
          coordinator={coordinator}
          onCoordinator={onCoordinator}
        />
      )}
      {!coordinator && <WorktreeChoice dir={dir} on={worktree} onChange={onWorktree} />}
      {!coordinator && <DockerMark className="new-chat-bar__note" iconSize={14} agent={agents.find((a) => a.id === agentId)} folder={folderOf(dir, folders)} />}
      {browsing && <FolderDialog initial={dir} onSelect={onDir} onClose={() => setBrowsing(false)} />}
    </div>
  );
}

/** That the agent's commands run in a container, and from which image. */
export function DockerMark({
  className,
  iconSize,
  agent,
  folder,
}: {
  className: string;
  iconSize: number;
  agent: AgentSummary | undefined;
  folder: ChatFolder;
}) {
  const { t } = useTranslation();
  if (agent?.docker === undefined) return null;
  const image = folder.dockerImage || agent.docker;
  return (
    <span className={className} title={image ? t('chat.dockerHint', { image }) : t('chat.dockerNoImage')}>
      <ContainerIcon size={iconSize} />
      {t('chat.inDocker')}
    </span>
  );
}

/** Whether the agent works itself or coordinates tasks. Changed in the middle of
 *  a turn, it holds from the next one. */
export function ModeSelect({
  className,
  iconSize,
  coordinator,
  onCoordinator,
}: {
  className: string;
  iconSize: number;
  coordinator: boolean;
  onCoordinator: (on: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <label className={className} title={t('chat.modeHint')}>
      <TaskIcon size={iconSize} />
      <select aria-label={t('chat.mode')} value={coordinator ? 'tasks' : 'work'} onChange={(e) => onCoordinator(e.target.value === 'tasks')}>
        <option value="work">{t('chat.modeWork')}</option>
        <option value="tasks">{t('chat.modeCoordinate')}</option>
      </select>
    </label>
  );
}
