// The first tab of the chat's panel: where the conversation works, how full its
// context is, who answers, and what the plugins add.

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { nameOf, useGitHead, type GitHead } from './ChatBranch.js';
import { FolderKindIcon } from './ChatSidebar.js';
import type { AgentSummary, CanvasSummary, ChatFolder, ContextUsage, PluginPage } from './bridge.js';
import { meterOf } from './compaction_state.js';
import { MeterBar, num, type ContextActions } from './ContextMeter.js';
import { AgentIcon, CanvasIcon, GitIcon, SpinnerIcon, TaskIcon, ToolIcon, WarningIcon } from './icons.js';
import { PluginMenu } from './PluginMenu.js';
import { pluginSections, type SelectOption } from './plugin_frames.js';
import { dirLabel } from './session_groups.js';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="chat-details__section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Row({ icon, title, hint, path, on = false }: {
  icon: ReactNode;
  title: string;
  hint?: string;
  /** On one line, whole when pointed at. */
  path?: string;
  on?: boolean;
}) {
  return (
    <div className={`chat-details__row${on ? ' chat-details__row--on' : ''}`}>
      {icon}
      <span>
        <b>{title}</b>
        {hint && <small>{hint}</small>}
        {path && <small className="chat-details__path" title={path}>{path}</small>}
      </span>
    </div>
  );
}

function Pair({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="chat-details__pair">
      <span>{name}</span>
      <span>{children}</span>
    </div>
  );
}

/** Where the conversation works: its folder, or a worktree made from it. */
export function ChatPlace({ dir, folders, folder, worktree, refresh, shown, preparing, onStop, children }: {
  /** Where the conversation belongs, '' for no folder. */
  dir: string;
  folders: ChatFolder[];
  folder: ChatFolder;
  worktree?: { branch: string; dir: string };
  /** Changes when the branch or the files may have. */
  refresh: unknown;
  /** The panel is on screen: counting the files has a cost. */
  shown: boolean;
  /** The command of the bootstrap under way, '' before the first; null when no worktree is being made. */
  preparing: string | null;
  onStop: () => void;
  /** What can be done about it. */
  children: (head: GitHead | null) => ReactNode;
}) {
  const { t } = useTranslation();
  const head = useGitHead(shown && preparing === null ? worktree?.dir ?? dir : '', refresh, true);
  const branch = head ? nameOf(head) : worktree?.branch;
  if (preparing !== null) {
    return (
      <Section title={t('details.place')}>
        <Row icon={<SpinnerIcon size={15} className="chat-details__spin" />} title={t('chat.worktreePreparing')} on />
        {preparing && <code className="chat-details__command">{preparing}</code>}
        <p>{t('details.preparingHint')}</p>
        <div className="chat-details__buttons">
          <button type="button" className="btn btn--secondary" onClick={onStop}>{t('composer.stop')}</button>
        </div>
      </Section>
    );
  }
  const branchRow = branch && (
    <Row
      key="branch"
      icon={<GitIcon size={15} />}
      title={branch}
      hint={head ? t('details.changes', { count: head.changes ?? 0 }) : undefined}
      on={!!worktree}
    />
  );
  const folderRow = (
    <Row
      key="folder"
      icon={<FolderKindIcon folder={folder} size={15} />}
      title={dir ? dirLabel(dir, folders) : t('chat.noFolder')}
      hint={worktree && t('details.folderUntouched')}
      path={worktree ? undefined : dir}
    />
  );
  return (
    <Section title={t('details.place')}>
      {worktree ? [branchRow, folderRow] : [folderRow, branchRow]}
      {children(head)}
    </Section>
  );
}

/** Whether the agent works itself or coordinates tasks. Changed in the middle of
 *  a turn, it holds from the next one. */
export function ChatMode({ coordinator, onCoordinator }: { coordinator: boolean; onCoordinator: (on: boolean) => void }) {
  const { t } = useTranslation();
  const choice = (on: boolean, icon: ReactNode, name: string, hint: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={coordinator === on}
      className={`chat-details__choice${coordinator === on ? ' chat-details__choice--on' : ''}`}
      onClick={() => coordinator !== on && onCoordinator(on)}
    >
      <Row icon={icon} title={name} hint={hint} on={coordinator === on} />
    </button>
  );
  return (
    <Section title={t('chat.mode')}>
      <div className="chat-details__choices" role="radiogroup" aria-label={t('chat.mode')}>
        {choice(false, <ToolIcon size={15} />, t('chat.modeWork'), t('details.workHint'))}
        {choice(true, <TaskIcon size={15} />, t('chat.modeCoordinate'), t('details.coordinateHint'))}
      </div>
      <p>{t('details.modeWhen')}</p>
    </Section>
  );
}

/** Where the agent's commands run, when that is a container. */
export function ChatDocker({ agent, folder }: { agent: AgentSummary | undefined; folder: ChatFolder }) {
  const { t } = useTranslation();
  if (agent?.docker === undefined) return null;
  const image = folder.dockerImage || agent.docker;
  return (
    <Section title={t('details.docker')}>
      {image ? (
        <>
          <Pair name={t('details.image')}>
            <code>{image}</code>
          </Pair>
          <Pair name={t('details.imageFrom')}>
            {folder.dockerImage ? t('details.fromProject', { name: folder.name }) : t('details.fromAgent', { name: agent.name })}
          </Pair>
          <Pair name={t('details.network')}>{t(agent.dockerOffline ? 'details.networkOff' : 'details.networkOn')}</Pair>
        </>
      ) : (
        <p className="compaction-warning">
          <WarningIcon size={13} />
          <span>{t('chat.dockerNoImage')}</span>
        </p>
      )}
    </Section>
  );
}

export function ChatContext({ usage, actions }: { usage: ContextUsage; actions: ContextActions }) {
  const { t } = useTranslation();
  const { lastTokens, contextWindow, percent, compaction } = usage;
  const { dead } = meterOf(usage);
  const rule =
    compaction?.mode === 'percent'
      ? t('details.compactsAtPercent', { value: compaction.value })
      : compaction?.mode === 'tokens'
        ? t('details.compactsAtTokens', { value: num(compaction.value!) })
        : t('compaction.name');
  return (
    <Section title={t('details.context')}>
      <div className="chat-details__figure">
        <b>{percent !== null ? `${percent}%` : num(lastTokens)}</b>
        <span>
          {contextWindow
            ? t('details.ofWindow', { used: num(lastTokens), window: num(contextWindow) })
            : t('details.tokens')}
        </span>
      </div>
      <MeterBar usage={usage} />
      {dead ? (
        <p className="compaction-warning">
          <WarningIcon size={13} />
          <span>{t('compaction.deadWhy', { value: compaction!.value, model: compaction!.model })}</span>
        </p>
      ) : (
        compaction && (
          <Pair name={rule}>
            {compaction.mode === 'agent'
              ? t('compaction.byAgentLong')
              : [compaction.mode === 'off' && t('compaction.offShort'), t(compaction.own ? 'compaction.fromAgent' : 'compaction.fromGeneral')]
                  .filter(Boolean)
                  .join(', ')}
          </Pair>
        )
      )}
      {compaction && (actions.compact || compaction.mode !== 'agent') && (
        <div className="chat-details__buttons">
          {actions.compact && (
            <button
              type="button"
              className="btn btn--secondary"
              disabled={actions.busy}
              title={actions.busy ? t('compaction.nowBusy') : undefined}
              onClick={actions.compact}
            >
              {t('compaction.now')}
            </button>
          )}
          {compaction.mode !== 'agent' && (
            <button
              type="button"
              className={`btn ${dead ? 'btn--primary' : 'btn--secondary'}`}
              onClick={() => actions.change(dead || compaction.own ? 'agent' : 'general')}
            >
              {t(dead ? 'compaction.setTokens' : 'compaction.change')}
            </button>
          )}
        </div>
      )}
    </Section>
  );
}

export function ChatAgent({ agent }: { agent: AgentSummary | undefined }) {
  const { t } = useTranslation();
  if (!agent) return null;
  return (
    <Section title={t('chat.agent')}>
      <Row icon={<AgentIcon size={15} />} title={agent.name} hint={agent.model || agent.provider} />
    </Section>
  );
}

/** The conversation's canvases whose tab was closed. */
export function ClosedCanvases({ canvases, onOpen }: { canvases: CanvasSummary[]; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const closed = canvases.filter((c) => !c.open);
  if (closed.length === 0) return null;
  return (
    <Section title={t('details.closedCanvases')}>
      {closed.map((c) => (
        <button key={c.id} type="button" className="chat-details__link" title={t('canvas.openTab')} onClick={() => onOpen(c.id)}>
          <CanvasIcon size={15} />
          <span>{c.name}</span>
        </button>
      ))}
    </Section>
  );
}

/** What each plugin adds: its menus, whether it gives the agent instructions,
 *  which are not in the conversation, and its page. */
export function PluginSections({
  pages,
  options,
  choices,
  instructions,
  onChoose,
  frame,
}: {
  pages: PluginPage[];
  options: Record<string, SelectOption[]>;
  choices: Record<string, string>;
  instructions: Record<string, string>;
  onChoose: (key: string, value: string) => void;
  frame: (page: PluginPage) => ReactNode;
}) {
  const { t } = useTranslation();
  return pluginSections(pages, options, instructions).map(({ id, title, selects, speaks, panel }) => (
    <Section key={id} title={title}>
      {selects.map((select) => (
        <PluginMenu
          key={select.key}
          label={select.label}
          labelled={select.label !== title}
          options={options[select.key]!}
          choice={choices[select.key]}
          onChoose={(value) => onChoose(select.key, value)}
        />
      ))}
      {speaks && <p>{t('details.addsInstructions')}</p>}
      {panel && (
        <div className="chat-details__page" style={{ height: panel.height }}>
          {frame(panel)}
        </div>
      )}
    </Section>
  ));
}
