import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentSummary, ChatFolder } from './bridge.js';
import { FolderKindIcon } from './ChatSidebar.js';
import { FolderDialog } from './FolderPicker.js';
import { AgentIcon, ChevronDownIcon } from './icons.js';
import { dirLabel, folderOf } from './session_groups.js';

/** Where a new conversation works and with whom. Both are fixed once it starts. */
export function NewChatBar({
  agents,
  folders,
  agentId,
  dir,
  onAgent,
  onDir,
}: {
  agents: AgentSummary[];
  folders: ChatFolder[];
  agentId: string;
  dir: string;
  onAgent: (agentId: string) => void;
  onDir: (dir: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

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
      {browsing && <FolderDialog initial={dir} onSelect={onDir} onClose={() => setBrowsing(false)} />}
    </div>
  );
}
