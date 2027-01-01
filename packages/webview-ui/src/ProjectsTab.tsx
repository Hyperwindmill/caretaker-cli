import { errorOf } from './server_text.js';
import React, { useCallback, useEffect, useState, useRef, useMemo } from 'react';
import type { AgentSummary, SessionSummary, TaskRequestInfo, ViewToHost } from './bridge.js';
import { TaskRequest } from './TaskRequest.js';
import { DeleteIcon, WarningIcon, ToolIcon, PauseIcon, ActivateIcon, GitIcon, ArchiveIcon, EditIcon, BackIcon, ChatIcon, ChevronDownIcon, ChevronRightIcon, DocIcon } from './icons.js';
import { usePhone } from './use_narrow.js';
import { MarkdownText } from './MarkdownText.js';
import { MessageList } from './MessageList.js';
import { Composer } from './Composer.js';
import { TaskCycleView } from './TaskCycleView.js';
import { blockedReasonText, taskMessagesToChatItems, type TaskMessage } from './task_timeline.js';
import type { CycleItem } from './chat_state.js';
import { Trans, useTranslation } from 'react-i18next';
import { dateLocale } from './i18n/index.js';

interface Project {
  id: string;
  name: string;
  description: string;
  workingDir: string;
  agentId: string;
  active: boolean;
  plannerAgentId?: string | null;
  reviewerAgentId?: string | null;
}

interface ChecklistItem {
  id: string;
  text: string;
  status: 'pending' | 'in_progress' | 'done' | 'skipped';
  order: number;
}

interface Task {
  id: string;
  projectId: string;
  seq?: number;
  title: string;
  objective: string;
  checklist: ChecklistItem[];
  status: 'draft' | 'planning' | 'active' | 'reviewing' | 'paused' | 'blocked' | 'done';
  blockedReason: string | null;
  noProgressCount: number;
  maxNoProgress: number;
  lockedAt: string | null;
  branch: string | null;
  worktreePath: string | null;
  archived?: boolean;
  /** The chat that started it. */
  origin?: { agentId: string; sessionId: string } | null;
  merged?: { into: string } | null;
  request?: TaskRequestInfo | null;
  agentId?: string | null;
  plannerAgentId?: string | null;
  reviewerAgentId?: string | null;
  planningEnabled?: boolean | null;
  reviewEnabled?: boolean | null;
  sddEnabled?: boolean | null;
  maxRunSeconds?: number | null;
  createdAt: string;
  updatedAt: string;
}

interface ProjectsTabProps {
  agents: AgentSummary[];
  onOpenSettings?: () => void;
  sessions: SessionSummary[];
  onOpenChat: (chat: SessionSummary) => void;
  /** A task to open at once, from the chat list. */
  open?: { id: string; projectId: string } | null;
  /** Told of the task on screen, null for none. */
  onShowTask?: (id: string | null) => void;
  /** Host channel: task cycles are watched over the same socket as the chat. */
  postMessage: (msg: ViewToHost) => void;
}

// --- localStorage persistence for the task view (per-browser conveniences).
// The selected project is NOT here: it lives server-side in ui-state.json,
// because the desktop app gets a new origin (port) on every launch.
const LS_ARCHIVED_KEY = 'caretaker.taskView.showArchived';

function persistLastProject(id: string): void {
  void fetch('/api/ui-state', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lastProjectId: id }),
  }).catch(() => {});
}

function loadShowArchived(): boolean {
  try {
    return localStorage.getItem(LS_ARCHIVED_KEY) === '1';
  } catch {
    return false;
  }
}

function saveShowArchived(v: boolean): void {
  try {
    localStorage.setItem(LS_ARCHIVED_KEY, v ? '1' : '0');
  } catch {
    /* ignore */
  }
}

const PAGE_SIZE = 20;

/** Filter value of the t('tasks.list.all') entry. Not a valid project slug, so it can never
 *  clash with a project; persisted as lastProjectId like any other pick. */
const ALL_PROJECTS = '*';

export function ProjectsTab({ agents, sessions, onOpenChat, open, onShowTask, onOpenSettings, postMessage }: ProjectsTabProps) {
  const { t } = useTranslation();
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(open?.projectId ?? null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [tasksLoaded, setTasksLoaded] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(open?.id ?? null);
  /** Until the first project is set: that one keeps the task it opens on. */
  const openingTask = useRef(!!open);
  const [taskMessages, setTaskMessages] = useState<TaskMessage[]>([]);

  // View router: which route is active in the main pane.
  const [view, setView] = useState<'list' | 'log' | 'edit'>(open ? 'log' : 'list');
  const shown = view === 'list' ? null : selectedTaskId;
  useEffect(() => {
    onShowTask?.(shown);
    return () => onShowTask?.(null);
  }, [shown, onShowTask]);
  // Pagination for the list/table view.
  const [page, setPage] = useState(0);

  // Modals / forms
  const [isNewTaskOpen, setIsNewTaskOpen] = useState(false);
  const [newTask, setNewTask] = useState({
    title: '',
    objective: '',
    checklistText: '',
    startActive: true,
    agentId: '',
    plannerAgentId: '',
    reviewerAgentId: '',
  });
  // Project of the new task, asked only while the filter is on t('tasks.list.all').
  const [newTaskProjectId, setNewTaskProjectId] = useState('');

  const [isSending, setIsSending] = useState(false);
  const [showArchived, setShowArchived] = useState<boolean>(loadShowArchived);
  // Inline confirm dialog (VSCode webviews disable window.confirm()).
  const [pendingConfirm, setPendingConfirm] = useState<{
    type: 'delete' | 'discard' | 'archive';
    task: Task;
  } | null>(null);
  const [taskError, setTaskError] = useState<string | null>(null);

  const threadIntervalRef = useRef<NodeJS.Timeout | null>(null);
  // Latest task-list request: an older, slower answer must not replace it.
  const tasksRequestRef = useRef(0);

  useEffect(() => {
    // The saved project is applied before the list arrives, so the "default to
    // the first project" effect below never overrides it.
    void (async () => {
      try {
        const res = open ? null : await fetch('/api/ui-state');
        if (res?.ok) {
          const { lastProjectId } = await res.json();
          if (typeof lastProjectId === 'string') setSelectedProjectId(lastProjectId);
        }
      } catch {
        /* no saved project: the first one is selected */
      }
      await fetchProjects();
    })();
    return () => {
      stopThreadPolling();
    };
  }, []);

  // When projects first load and no saved project is selected, default to the first.
  useEffect(() => {
    if (projects.length > 0 && selectedProjectId === null) {
      setSelectedProjectId(projects[0].id);
    }
    // If the saved project no longer exists, fall back to the first.
    if (projects.length > 0 && selectedProjectId !== null && selectedProjectId !== ALL_PROJECTS && !projects.some((p) => p.id === selectedProjectId)) {
      setSelectedProjectId(projects[0].id);
    }
    if (projects.length === 0 && !openingTask.current) {
      setSelectedProjectId(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects]);

  // Persist the show-archived preference (the project is persisted on pick).
  useEffect(() => {
    saveShowArchived(showArchived);
  }, [showArchived]);

  useEffect(() => {
    if (selectedProjectId !== null) {
      fetchTasks(selectedProjectId);
      if (openingTask.current) {
        openingTask.current = false;
        return;
      }
      // Switching project returns to the list view and clears any open task.
      setView('list');
      setSelectedTaskId(null);
      setTaskMessages([]);
      setPage(0);
      stopThreadPolling();
    } else {
      setTasks([]);
    }
  }, [selectedProjectId, showArchived]);

  useEffect(() => {
    if (selectedTaskId !== null) {
      fetchTaskMessages(selectedTaskId);
      startThreadPolling(selectedTaskId);
    } else {
      stopThreadPolling();
    }
  }, [selectedTaskId]);

  const fetchProjects = async () => {
    try {
      const res = await fetch('/api/projects');
      if (res.ok) {
        const data = await res.json();
        setProjects(data);
      }
    } catch (err) {
      console.error('Failed to fetch projects:', err);
    }
  };

  /** Loads the task list of a filter value: one project, or ALL_PROJECTS. */
  const fetchTasks = async (filter: string) => {
    const request = ++tasksRequestRef.current;
    try {
      const qs = showArchived ? '?archived=true' : '';
      const res = await fetch(filter === ALL_PROJECTS ? `/api/tasks${qs}` : `/api/projects/${filter}/tasks${qs}`);
      if (res.ok) {
        const data = await res.json();
        if (request === tasksRequestRef.current) {
          setTasks(data);
          setTasksLoaded(true);
        }
      }
    } catch (err) {
      console.error('Failed to fetch tasks:', err);
    }
  };

  const fetchTaskMessages = async (taskId: string) => {
    try {
      const res = await fetch(`/api/tasks/${taskId}/messages`);
      if (res.ok) {
        const data = await res.json();
        setTaskMessages(data);
      }
    } catch (err) {
      console.error('Failed to fetch messages:', err);
    }
  };

  const startThreadPolling = (taskId: string) => {
    stopThreadPolling();
    // Poll for new messages every 3 seconds while viewing a task to show autonomous progress live!
    threadIntervalRef.current = setInterval(() => {
      fetchTaskMessages(taskId);
      if (selectedProjectId !== null) {
        fetchTasks(selectedProjectId); // Refresh tasks list to sync checklist items too!
      }
    }, 3000);
  };

  const stopThreadPolling = () => {
    if (threadIntervalRef.current) {
      clearInterval(threadIntervalRef.current);
      threadIntervalRef.current = null;
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const projectId = selectedProjectId === ALL_PROJECTS ? newTaskProjectId : selectedProjectId;
    if (!newTask.title || !projectId || selectedProjectId === null) return;

    const checklistItems = newTask.checklistText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((text) => ({ text }));

    try {
      const res = await fetch(`/api/projects/${projectId}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newTask.title,
          objective: newTask.objective,
          checklist: checklistItems,
          startActive: newTask.startActive,
          agentId: newTask.agentId || undefined,
          plannerAgentId: newTask.plannerAgentId || undefined,
          reviewerAgentId: newTask.reviewerAgentId || undefined,
        }),
      });
      if (res.ok) {
        setIsNewTaskOpen(false);
        setNewTask({ title: '', objective: '', checklistText: '', startActive: true, agentId: '', plannerAgentId: '', reviewerAgentId: '' });
        fetchTasks(selectedProjectId);
      }
    } catch (err) {
      console.error('Failed to create task:', err);
    }
  };
  const handleToggleTaskStatus = async (task: Task) => {
    // Reviewing behaves like active for the toggle: the button pauses it.
    const newStatus =
      task.status === 'active' || task.status === 'reviewing' || task.status === 'planning' ? 'paused' : 'active';
    try {
      const res = await fetch(`/api/tasks/${task.id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });
      if (res.ok) {
        if (selectedProjectId !== null) fetchTasks(selectedProjectId);
      }
    } catch (err) {
      console.error('Failed to toggle status:', err);
    }
  };

  const handleDiscardWorktree = async (task: Task) => {
    // VSCode webviews disable window.confirm(); use an inline overlay instead.
    setPendingConfirm({ type: 'discard', task });
  };

  const handleArchiveToggle = async (task: Task) => {
    const isArchived = !!task.archived;
    const action = isArchived ? 'unarchive' : 'archive';
    try {
      const res = await fetch(`/api/tasks/${task.id}/${action}`, { method: 'POST' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setTaskError(errorOf(body) || t(`tasks.errors.${action}`));
      } else {
        // Navigate back to the list after a successful toggle, mirroring delete.
        // Without this, archiving with t('tasks.list.showArchived') off removes the task from
        // `tasks`, leaving the edit/log view pointing at an undefined selectedTask
        // and rendering the alarming "Task not found" fallback.
        if (selectedTaskId === task.id) {
          setSelectedTaskId(null);
          setTaskMessages([]);
          stopThreadPolling();
          setView('list');
        }
        if (selectedProjectId !== null) fetchTasks(selectedProjectId);
      }
    } catch (err) {
      setTaskError(`${t(`tasks.errors.${action}`)}: ${String(err)}`);
    }
  };

  const handleDeleteTask = async (task: Task) => {
    // VSCode webviews disable window.confirm(); use an inline overlay instead.
    setPendingConfirm({ type: 'delete', task });
  };

  // Inline-archive from the list view (with a confirm overlay, one click).
  const handleArchiveFromList = (task: Task) => {
    setPendingConfirm({ type: 'archive', task });
  };

  const confirmPendingAction = async (): Promise<void> => {
    if (!pendingConfirm) return;
    const { type, task } = pendingConfirm;
    setPendingConfirm(null);

    if (type === 'delete') {
      try {
        const res = await fetch(`/api/tasks/${task.id}`, { method: 'DELETE' });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          setTaskError(errorOf(body) || t('tasks.errors.deleteTask'));
        } else {
          if (selectedTaskId === task.id) {
            setSelectedTaskId(null);
            setTaskMessages([]);
            stopThreadPolling();
            setView('list');
          }
          if (selectedProjectId !== null) fetchTasks(selectedProjectId);
        }
      } catch (err) {
        setTaskError(`${t('tasks.errors.deleteTask')}: ${String(err)}`);
      }
    } else if (type === 'discard') {
      try {
        const res = await fetch(`/api/tasks/${task.id}/discard-worktree`, { method: 'POST' });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          setTaskError(errorOf(body) || t('tasks.errors.discardWorktree'));
        } else {
          if (selectedProjectId !== null) fetchTasks(selectedProjectId);
          if (selectedTaskId === task.id) {
            fetchTaskMessages(task.id);
          }
        }
      } catch (err) {
        setTaskError(`${t('tasks.errors.discardWorktree')}: ${String(err)}`);
      }
    } else if (type === 'archive') {
      await handleArchiveToggle(task);
    }
  };

  const cancelPendingAction = (): void => {
    setPendingConfirm(null);
  };

  // Dismiss the confirm dialog on Escape (parity with window.confirm()).
  useEffect(() => {
    if (!pendingConfirm) return;
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        setPendingConfirm(null);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pendingConfirm]);

  // Auto-dismiss error banner after 5 seconds.
  useEffect(() => {
    if (!taskError) return;
    const t = setTimeout(() => setTaskError(null), 5000);
    return () => clearTimeout(t);
  }, [taskError]);

  const handleToggleChecklistItem = async (task: Task, item: ChecklistItem) => {
    const newStatus = item.status === 'done' ? 'pending' : 'done';
    try {
      const res = await fetch(`/api/tasks/${task.id}/checklist-item`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId: item.id, status: newStatus }),
      });
      if (res.ok) {
        if (selectedProjectId !== null) fetchTasks(selectedProjectId);
      }
    } catch (err) {
      console.error('Failed to toggle checklist item:', err);
    }
  };

  const handleSendMessage = async (text: string): Promise<boolean> => {
    if (!text.trim() || selectedTaskId === null || isSending) return false;
    setIsSending(true);
    try {
      const res = await fetch(`/api/tasks/${selectedTaskId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: text.trim() }),
      });
      if (res.ok) {
        fetchTaskMessages(selectedTaskId);
        if (selectedProjectId !== null) fetchTasks(selectedProjectId);
        return true;
      }
    } catch (err) {
      console.error('Failed to send message:', err);
    } finally {
      setIsSending(false);
    }
    return false;
  };

  // Open a task in the log view.
  const openTaskLog = (task: Task) => {
    setSelectedTaskId(task.id);
    setView('log');
  };

  // Open a task in the edit view.
  const openTaskEdit = (task: Task) => {
    setSelectedTaskId(task.id);
    setView('edit');
  };

  // Reassign a task's agent (null = project default).
  const handleSetTaskAgent = async (task: Task, role: 'developer' | 'planner' | 'reviewer', agentId: string) => {
    try {
      const res = await fetch(`/api/tasks/${task.id}/agent`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId: agentId || null, role }),
      });
      if (res.ok) {
        if (selectedProjectId !== null) fetchTasks(selectedProjectId);
      } else {
        const data = await res.json().catch(() => ({}));
        setTaskError(errorOf(data) || t('tasks.errors.reassignAgent'));
      }
    } catch (err) {
      console.error('Failed to set task agent:', err);
      setTaskError(t('tasks.errors.reassignAgent'));
    }
  };

  const handleSetTaskFlag = async (task: Task, flag: 'planningEnabled' | 'reviewEnabled' | 'sddEnabled', value: boolean | null) => {
    try {
      const res = await fetch(`/api/tasks/${task.id}/flags`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [flag]: value }),
      });
      if (res.ok) {
        if (selectedProjectId !== null) fetchTasks(selectedProjectId);
      } else {
        const data = await res.json().catch(() => ({}));
        setTaskError(errorOf(data) || t('tasks.errors.updateTaskSetting'));
      }
    } catch (err) {
      console.error('Failed to set task flag:', err);
      setTaskError(t('tasks.errors.updateTaskSetting'));
    }
  };

  const handleSetTaskMaxRun = async (task: Task, value: number | null) => {
    try {
      const res = await fetch(`/api/tasks/${task.id}/flags`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxRunSeconds: value }),
      });
      if (res.ok) {
        if (selectedProjectId !== null) fetchTasks(selectedProjectId);
      } else {
        const data = await res.json().catch(() => ({}));
        setTaskError(errorOf(data) || t('tasks.errors.updateTaskSetting'));
      }
    } catch (err) {
      console.error('Failed to set task max run seconds:', err);
      setTaskError(t('tasks.errors.updateTaskSetting'));
    }
  };

  // Rewrite a task's title/objective from the edit view.
  const handleSaveTaskDetails = async (task: Task, title: string, objective: string) => {
    setTaskError(null);
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, objective }),
      });
      if (res.ok) {
        if (selectedProjectId !== null) fetchTasks(selectedProjectId);
      } else {
        const data = await res.json().catch(() => ({}));
        setTaskError(errorOf(data) || t('tasks.errors.saveTaskDetails'));
      }
    } catch (err) {
      console.error('Failed to save task details:', err);
      setTaskError(t('tasks.errors.saveTaskDetails'));
    }
  };

  // Back to the list view (keeps selected project).
  const backToList = () => {
    setView('list');
    setSelectedTaskId(null);
    setTaskMessages([]);
    stopThreadPolling();
  };

  const selectedTask = tasks.find((t) => t.id === selectedTaskId);
  const from = selectedTask?.origin;
  const chat = from && sessions.find((s) => s.id === from.sessionId && s.agentId === from.agentId);
  // Under t('tasks.list.all') the project is the open task's own (none in the list view).
  const showsAll = selectedProjectId === ALL_PROJECTS;
  const selectedProject = projects.find((p) => p.id === (showsAll ? selectedTask?.projectId : selectedProjectId));
  const selectedProjectAgentName = agents.find((a) => a.id === selectedProject?.agentId)?.name || t('tasks.defaultAgent');

  // Resolve the agent identity (name · model) behind each assistant bubble in the
  // task thread, so it's not just "assistant". Same fallback chain as the runtime:
  // task role id → project role id → project developer → first agent.
  const taskAgentLabels = useMemo(() => {
    if (!selectedTask) return undefined;
    const agentLabelFor = (agentId?: string | null): string | undefined => {
      const a = agents.find((x) => x.id === agentId);
      return a ? [a.name, a.model].filter(Boolean).join(' · ') : undefined;
    };
    const developerId = selectedTask.agentId || selectedProject?.agentId || agents[0]?.id;
    return {
      developer: agentLabelFor(developerId),
      planner: agentLabelFor(selectedTask.plannerAgentId || selectedProject?.plannerAgentId || developerId),
      reviewer: agentLabelFor(selectedTask.reviewerAgentId || selectedProject?.reviewerAgentId || developerId),
    };
    // Dependencies: the agent ids from task + project, and the agents array.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selectedTask?.agentId,
    selectedTask?.plannerAgentId,
    selectedTask?.reviewerAgentId,
    selectedProject?.agentId,
    selectedProject?.plannerAgentId,
    selectedProject?.reviewerAgentId,
    selectedTask,
    agents,
  ]);

  const reviewRound = selectedTask
    ? taskMessages.filter((m) => m.messageType === 'review').length + 1
    : 1;
  const isActiveLike = selectedTask
    ? selectedTask.status === 'active' || selectedTask.status === 'reviewing' || selectedTask.status === 'planning'
    : false;

  // --- Status color helper (shared by list + log + edit views) ---
  const statusColor = (status: Task['status']): string => {
    switch (status) {
      case 'active':
        return '#22c55e';
      case 'planning':
        return '#06b6d4';
      case 'reviewing':
        return '#a855f7';
      case 'paused':
        return '#eab308';
      case 'blocked':
        return '#f97316';
      case 'done':
        return '#3b82f6';
      default:
        return '#64748b'; // draft
    }
  };

  // --- Pagination for the list view ---
  const totalPages = Math.max(1, Math.ceil(tasks.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageStart = safePage * PAGE_SIZE;
  const pageTasks = tasks.slice(pageStart, pageStart + PAGE_SIZE);

  return (
    <div className="app" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {/* MAIN PANE — full width, view router */}
      <main className="app__chat-pane" style={{ flex: 1, display: 'flex', flexDirection: 'column', background: 'var(--vscode-editor-background)' }}>
        {projects.length === 0 ? (
          <div className="app__empty-state">
            <p>
              <Trans t={t} i18nKey="tasks.noProjects" components={{ settings: <button className="app__link-btn" onClick={onOpenSettings} /> }} />
            </p>
          </div>
        ) : selectedProject || showsAll ? (
          view === 'list' ? (
            <TaskListView
              projects={projects}
              selectedProjectId={selectedProjectId}
              onProjectChange={(id) => {
                setSelectedProjectId(id);
                persistLastProject(id);
              }}
              project={selectedProject}
              agentName={selectedProjectAgentName}
              agents={agents}
              tasks={pageTasks}
              allTasksCount={tasks.length}
              page={safePage}
              totalPages={totalPages}
              onPageChange={setPage}
              showArchived={showArchived}
              onToggleArchived={() => setShowArchived(!showArchived)}
              onNewTask={() => {
                // Preselected only when there is nothing to choose.
                setNewTaskProjectId(projects.length === 1 ? projects[0].id : '');
                setIsNewTaskOpen(true);
              }}
              onOpenLog={openTaskLog}
              onOpenEdit={openTaskEdit}
              onArchive={handleArchiveFromList}
              statusColor={statusColor}
            />
          ) : view === 'log' && selectedTask ? (
            <TaskLogView
              task={selectedTask}
              taskMessages={taskMessages}
              agentLabels={taskAgentLabels}
              agents={agents}
              isActiveLike={isActiveLike}
              reviewRound={reviewRound}
              onSend={handleSendMessage}
              isSending={isSending}
              postMessage={postMessage}
              onBack={backToList}
              onEdit={() => setView('edit')}
              onOpenChat={chat ? () => onOpenChat(chat) : undefined}
              onToggleChecklistItem={handleToggleChecklistItem}
              onToggleStatus={handleToggleTaskStatus}
              statusColor={statusColor}
            />
          ) : view === 'edit' && selectedTask ? (
            <TaskEditView
              task={selectedTask}
              agents={agents}
              onBack={backToList}
              onToggleStatus={handleToggleTaskStatus}
              onDiscardWorktree={handleDiscardWorktree}
              onArchiveToggle={handleArchiveToggle}
              onDelete={handleDeleteTask}
              onToggleChecklistItem={handleToggleChecklistItem}
              onSetAgent={handleSetTaskAgent}
              onSetFlag={handleSetTaskFlag}
              onSetMaxRun={handleSetTaskMaxRun}
              onSaveDetails={handleSaveTaskDetails}
              onOpenLog={() => setView('log')}
              statusColor={statusColor}
            />
          ) : !tasksLoaded ? null : (
            <div className="app__empty-state">
              <p>{t('tasks.notFound')}</p>
              <button className="settings-panel__back-btn" onClick={backToList} style={{ marginTop: '12px' }}>
                ← {t('tasks.backToList')}
              </button>
            </div>
          )
        ) : null}
      </main>

      {/* NEW TASK MODAL */}
      {isNewTaskOpen && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 999,
          }}
        >
          <form
            onSubmit={handleCreateTask}
            className="confirm"
            style={{
              width: '420px',
              border: '1px solid var(--vscode-panel-border, oklch(var(--ink) / 0.1))',
              background: 'var(--vscode-sideBar-background)',
            }}
          >
            <div className="confirm__header">
              <span style={{ fontSize: '18px', display: 'inline-flex' }}><ToolIcon size={18} /></span>
              <span className="confirm__prompt" style={{ fontSize: 'var(--text-lg)' }}>{t('tasks.create.title')}</span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {showsAll && (
                <label style={{ fontSize: 'var(--text-sm)', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  {t('tasks.create.project')}
                  <select
                    required
                    value={newTaskProjectId}
                    onChange={(e) => setNewTaskProjectId(e.target.value)}
                    style={{
                      background: 'var(--vscode-input-background, #252526)',
                      color: 'var(--vscode-input-foreground)',
                      border: '1px solid var(--vscode-input-border, #3c3c3c)',
                      borderRadius: '4px',
                      padding: '6px 8px',
                      fontSize: 'var(--text-md)',
                      outline: 'none',
                    }}
                  >
                    <option value="" disabled>
                      {t('tasks.chooseProject')}
                    </option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label style={{ fontSize: 'var(--text-sm)', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {t('tasks.create.taskTitle')}
                <input
                  type="text"
                  required
                  placeholder={t('tasks.create.titlePlaceholder')}
                  value={newTask.title}
                  onChange={(e) => setNewTask({ ...newTask, title: e.target.value })}
                  style={{
                    background: 'var(--vscode-input-background, #252526)',
                    color: 'var(--vscode-input-foreground)',
                    border: '1px solid var(--vscode-input-border, #3c3c3c)',
                    borderRadius: '4px',
                    padding: '6px 8px',
                    fontSize: 'var(--text-md)',
                    outline: 'none',
                  }}
                />
              </label>

              <label style={{ fontSize: 'var(--text-sm)', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {t('tasks.create.objective')}
                <textarea
                  required
                  placeholder={t('tasks.create.objectivePlaceholder')}
                  value={newTask.objective}
                  onChange={(e) => setNewTask({ ...newTask, objective: e.target.value })}
                  style={{
                    background: 'var(--vscode-input-background, #252526)',
                    color: 'var(--vscode-input-foreground)',
                    border: '1px solid var(--vscode-input-border, #3c3c3c)',
                    borderRadius: '4px',
                    padding: '6px 8px',
                    fontSize: 'var(--text-md)',
                    height: '80px',
                    outline: 'none',
                    resize: 'none',
                  }}
                />
              </label>

              <label style={{ fontSize: 'var(--text-sm)', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {t('tasks.create.checklist')}
                <textarea
                  placeholder={t('tasks.create.checklistPlaceholder')}
                  value={newTask.checklistText}
                  onChange={(e) => setNewTask({ ...newTask, checklistText: e.target.value })}
                  style={{
                    background: 'var(--vscode-input-background, #252526)',
                    color: 'var(--vscode-input-foreground)',
                    border: '1px solid var(--vscode-input-border, #3c3c3c)',
                    borderRadius: '4px',
                    padding: '6px 8px',
                    fontSize: 'var(--text-md)',
                    height: '80px',
                    outline: 'none',
                    resize: 'none',
                  }}
                />
              </label>

              <label style={{ fontSize: 'var(--text-sm)', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {t('tasks.create.agent')}
                <select
                  value={newTask.agentId}
                  onChange={(e) => setNewTask({ ...newTask, agentId: e.target.value })}
                  style={{
                    background: 'var(--vscode-input-background, #252526)',
                    color: 'var(--vscode-input-foreground)',
                    border: '1px solid var(--vscode-input-border, #3c3c3c)',
                    borderRadius: '4px',
                    padding: '6px 8px',
                    fontSize: 'var(--text-md)',
                    outline: 'none',
                  }}
                >
                  <option value="">{t('tasks.projectDefault')}</option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.provider})
                    </option>
                  ))}
                </select>
              </label>

              <label style={{ fontSize: 'var(--text-sm)', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {t('tasks.create.planner')}
                <select
                  value={newTask.plannerAgentId}
                  onChange={(e) => setNewTask({ ...newTask, plannerAgentId: e.target.value })}
                  style={{
                    background: 'var(--vscode-input-background, #252526)',
                    color: 'var(--vscode-input-foreground)',
                    border: '1px solid var(--vscode-input-border, #3c3c3c)',
                    borderRadius: '4px',
                    padding: '6px 8px',
                    fontSize: 'var(--text-md)',
                    outline: 'none',
                  }}
                >
                  <option value="">{t('tasks.projectDefault')}</option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.provider})
                    </option>
                  ))}
                </select>
              </label>

              <label style={{ fontSize: 'var(--text-sm)', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {t('tasks.create.reviewer')}
                <select
                  value={newTask.reviewerAgentId}
                  onChange={(e) => setNewTask({ ...newTask, reviewerAgentId: e.target.value })}
                  style={{
                    background: 'var(--vscode-input-background, #252526)',
                    color: 'var(--vscode-input-foreground)',
                    border: '1px solid var(--vscode-input-border, #3c3c3c)',
                    borderRadius: '4px',
                    padding: '6px 8px',
                    fontSize: 'var(--text-md)',
                    outline: 'none',
                  }}
                >
                  <option value="">{t('tasks.projectDefault')}</option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.provider})
                    </option>
                  ))}
                </select>
              </label>

              <label style={{ fontSize: 'var(--text-md)', display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', marginTop: '4px' }}>
                <input
                  type="checkbox"
                  checked={newTask.startActive}
                  onChange={(e) => setNewTask({ ...newTask, startActive: e.target.checked })}
                  style={{ cursor: 'pointer' }}
                />
                <span>{t('tasks.create.startActive')}</span>
              </label>
            </div>

            <div className="confirm__buttons" style={{ justifyContent: 'flex-end', marginTop: '10px' }}>
              <button type="button" className="confirm__btn" onClick={() => setIsNewTaskOpen(false)}>
                {t('common.cancel')}
              </button>
              <button type="submit" className="confirm__btn confirm__btn--primary">
                {t('tasks.create.submit')}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Inline confirmation dialog (VSCode webviews disable window.confirm()) */}
      {pendingConfirm && (
        <div className="app__confirm-overlay" onClick={cancelPendingAction}>
          <div className="app__confirm-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="app__confirm-title">
              {pendingConfirm.type === 'delete'
                ? t('tasks.confirm.deleteTitle')
                : pendingConfirm.type === 'archive'
                ? t('tasks.confirm.archiveTitle')
                : t('tasks.confirm.discardTitle')}
            </div>
            <p className="app__confirm-message">
              {pendingConfirm.type === 'delete'
                ? t('tasks.confirm.delete', { id: pendingConfirm.task.id, title: pendingConfirm.task.title })
                : pendingConfirm.type === 'archive'
                ? t('tasks.confirm.archive', { id: pendingConfirm.task.id, title: pendingConfirm.task.title })
                : t('tasks.confirm.discardText', { id: pendingConfirm.task.id, branch: pendingConfirm.task.branch })}
            </p>
            <div className="app__confirm-buttons">
              <button className="app__confirm-btn" onClick={cancelPendingAction}>{t('common.cancel')}</button>
              <button
                className={`app__confirm-btn ${pendingConfirm.type === 'delete' ? 'app__confirm-btn--danger' : ''}`}
                onClick={confirmPendingAction}
              >
                {pendingConfirm.type === 'delete'
                  ? t('common.delete')
                  : pendingConfirm.type === 'archive'
                  ? t('tasks.archive')
                  : t('tasks.confirm.discard')}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Error banner for failed task actions (auto-dismisses after 5s) */}
      {taskError && (
        <div className="app__error-banner" onClick={() => setTaskError(null)} title={t('tasks.dismissError')}>
          {taskError}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// VIEW: LIST (paginated tasks table with project filter dropdown)
// ---------------------------------------------------------------------------

interface TaskListViewProps {
  projects: Project[];
  selectedProjectId: string | null;
  onProjectChange: (id: string) => void;
  /** Unset while the filter is on t('tasks.list.all'). */
  project?: Project;
  agentName: string;
  agents: AgentSummary[];
  tasks: Task[];
  allTasksCount: number;
  page: number;
  totalPages: number;
  onPageChange: (p: number) => void;
  showArchived: boolean;
  onToggleArchived: () => void;
  onNewTask: () => void;
  onOpenLog: (t: Task) => void;
  onOpenEdit: (t: Task) => void;
  onArchive: (t: Task) => void;
  statusColor: (s: Task['status']) => string;
}

function TaskListView({
  projects,
  selectedProjectId,
  onProjectChange,
  project,
  agentName,
  agents,
  tasks,
  allTasksCount,
  page,
  totalPages,
  onPageChange,
  showArchived,
  onToggleArchived,
  onNewTask,
  onOpenLog,
  onOpenEdit,
  onArchive,
  statusColor,
}: TaskListViewProps) {
  const { t } = useTranslation();
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Header: project filter dropdown, agent, + New Task, Show archived */}
      <div className="task-view__header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <select
            className="task-view__project-filter"
            value={selectedProjectId ?? undefined}
            onChange={(e) => onProjectChange(e.target.value)}
            style={{
              background: 'var(--vscode-input-background, #252526)',
              color: 'var(--vscode-input-foreground)',
              border: '1px solid var(--vscode-input-border, #3c3c3c)',
              borderRadius: '4px',
              padding: '4px 8px',
              fontSize: 'var(--text-base)',
              fontWeight: 600,
              outline: 'none',
              cursor: 'pointer',
            }}
          >
            <option value={ALL_PROJECTS}>{t('tasks.list.all')}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {project && <span style={{ fontSize: 'var(--text-xs)', opacity: 0.6 }}>{t('tasks.list.agent', { agent: agentName })}</span>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <label className="task-view__archived-toggle">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={onToggleArchived}
              style={{ cursor: 'pointer' }}
            />
            {t('tasks.list.showArchived')}
          </label>
          <button className="app__new-chat-btn" onClick={onNewTask} style={{ padding: '4px 10px', fontSize: 'var(--text-sm)' }}>
            {t('tasks.list.newTask')}
          </button>
        </div>
      </div>

      {/* Table */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '0 16px 16px' }}>
        {allTasksCount === 0 ? (
          <div className="app__empty-state">
            <p>{project ? t('tasks.list.emptyProject', { project: project.name }) : t('tasks.list.empty')}</p>
          </div>
        ) : (
          <table className="task-table">
            <thead>
              <tr>
                <th className="task-table__th" style={{ width: '60px' }}>#</th>
                <th className="task-table__th" style={{ width: '130px' }}>{t('tasks.create.project')}</th>
                <th className="task-table__th">{t('tasks.list.colTitle')}</th>
                <th className="task-table__th" style={{ width: '90px' }}>{t('tasks.list.colStatus')}</th>
                <th className="task-table__th" style={{ width: '100px' }}>{t('tasks.list.colAgent')}</th>
                <th className="task-table__th" style={{ width: '120px' }}>{t('tasks.checklist')}</th>
                <th className="task-table__th" style={{ width: '180px' }}>{t('tasks.list.colBranch')}</th>
                <th className="task-table__th" style={{ width: '150px' }}>{t('tasks.list.colUpdated')}</th>
                <th className="task-table__th" style={{ width: '70px' }}></th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => {
                const completedCount = task.checklist.filter((c) => c.status === 'done').length;
                const totalCount = task.checklist.length;
                const isArchived = !!task.archived;
                const updated = new Date(task.updatedAt);
                const updatedStr = isNaN(updated.getTime())
                  ? task.updatedAt
                  : updated.toLocaleString(dateLocale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
                return (
                  <tr
                    key={task.id}
                    className={`task-table__row${isArchived ? ' task-table__row--archived' : ''}`}
                    onClick={() => onOpenLog(task)}
                  >
                    <td className="task-table__td task-table__td--mono">{task.id}</td>
                    <td className="task-table__td">
                      {projects.find((p) => p.id === task.projectId)?.name || task.projectId}
                    </td>
                    <td className="task-table__td">
                      <span className="task-table__title">
                        {isArchived && <ArchiveIcon size={11} />}
                        {task.title}
                      </span>
                    </td>
                    <td className="task-table__td">
                      <span
                        className="task-table__badge"
                        style={{ background: statusColor(task.status) }}
                      >
                        {t(`tasks.status.${task.status}`)}
                      </span>
                    </td>
                    <td className="task-table__td" style={{ fontSize: 'var(--text-sm)' }}>
                      {task.agentId
                        ? (agents.find((a) => a.id === task.agentId)?.name || task.agentId)
                        : <span style={{ opacity: 0.4 }}>{t('tasks.list.defaultAgent')}</span>}
                    </td>
                    <td className="task-table__td">
                      {totalCount > 0 ? (
                        <div className="task-table__progress">
                          <span className="task-table__progress-bar">
                            <span
                              className="task-table__progress-fill"
                              style={{ width: `${(completedCount / totalCount) * 100}%` }}
                            />
                          </span>
                          <span className="task-table__progress-text">{completedCount}/{totalCount}</span>
                        </div>
                      ) : (
                        <span style={{ opacity: 0.4, fontSize: 'var(--text-sm)' }}>—</span>
                      )}
                    </td>
                    <td className="task-table__td">
                      {task.branch ? (
                        <span className="task-table__branch">
                          <GitIcon size={11} />
                          <code>{task.branch}</code>
                        </span>
                      ) : (
                        <span style={{ opacity: 0.4, fontSize: 'var(--text-sm)' }}>—</span>
                      )}
                    </td>
                    <td className="task-table__td task-table__td--muted">{updatedStr}</td>
                    <td className="task-table__td">
                      <div style={{ display: 'inline-flex', gap: '2px' }}>
                        <button
                          className="task-table__edit-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            onArchive(task);
                          }}
                          title={task.archived ? t('tasks.list.unarchiveTask') : t('tasks.confirm.archiveTitle')}
                          aria-label={task.archived ? t('tasks.list.unarchiveTask') : t('tasks.confirm.archiveTitle')}
                        >
                          <ArchiveIcon size={13} />
                        </button>
                        <button
                          className="task-table__edit-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenEdit(task);
                          }}
                          title={t('tasks.list.editTask')}
                          aria-label={t('tasks.list.editTask')}
                        >
                          <EditIcon size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination footer */}
      {totalPages > 1 && (
        <div className="task-table__pagination">
          <button
            className="task-table__page-btn"
            disabled={page === 0}
            onClick={() => onPageChange(page - 1)}
          >
            {t('tasks.list.prev')}
          </button>
          <span className="task-table__page-info">
            {t('tasks.list.page', { page: page + 1, pages: totalPages })}
          </span>
          <button
            className="task-table__page-btn"
            disabled={page >= totalPages - 1}
            onClick={() => onPageChange(page + 1)}
          >
            {t('tasks.list.next')}
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// VIEW: LOG (task execution thread + composer)
// ---------------------------------------------------------------------------

interface TaskLogViewProps {
  task: Task;
  taskMessages: TaskMessage[];
  agentLabels?: { developer?: string; planner?: string; reviewer?: string };
  agents: { id: string; name: string }[];
  isActiveLike: boolean;
  reviewRound: number;
  onSend: (text: string) => Promise<boolean>;
  isSending: boolean;
  postMessage: (msg: ViewToHost) => void;
  onBack: () => void;
  onEdit: () => void;
  /** Absent when no chat started the task, or that chat is gone. */
  onOpenChat?: () => void;
  onToggleChecklistItem: (t: Task, item: ChecklistItem) => void;
  onToggleStatus: (t: Task) => void;
  statusColor: (s: Task['status']) => string;
}

function TaskLogView({
  task,
  taskMessages,
  agentLabels,
  agents,
  isActiveLike,
  reviewRound,
  onSend,
  isSending,
  postMessage,
  onBack,
  onEdit,
  onOpenChat,
  onToggleChecklistItem,
  onToggleStatus,
  statusColor,
}: TaskLogViewProps) {
  const { t } = useTranslation();
  const completedCount = task.checklist.filter((c) => c.status === 'done').length;
  const totalCount = task.checklist.length;
  const chatItems = useMemo(() => taskMessagesToChatItems(taskMessages, agentLabels), [taskMessages, agentLabels]);
  // The cycle open in the full pane, if any. Its card is refreshed from the
  // thread on every poll, so the header outcome follows the cycle's end.
  const [openCycle, setOpenCycle] = useState<CycleItem | null>(null);
  // Controlled draft: the Composer clears on send, so a failed POST puts it back.
  const [draft, setDraft] = useState('');
  const [reading, setReading] = useState(false);
  const phone = usePhone();
  const [checklistOpen, setChecklistOpen] = useState(false);
  const checklistShown = !phone || checklistOpen;
  const openCycleItem = useCallback((item: CycleItem) => setOpenCycle(item), []);
  const autoOpenedFor = useRef<string | null>(null);
  // Opening a task whose latest cycle is still running lands on that cycle.
  // Decided once per open: the first time the thread has content.
  useEffect(() => {
    if (autoOpenedFor.current === task.id || taskMessages.length === 0) return;
    autoOpenedFor.current = task.id;
    const latest = [...chatItems].reverse().find((i): i is CycleItem => i.kind === 'cycle');
    if (latest && latest.outcome === 'running') setOpenCycle(latest);
  }, [task.id, taskMessages.length, chatItems]);
  const liveCycle = openCycle
    ? (chatItems.find((i): i is CycleItem => i.kind === 'cycle' && i.sessionId === openCycle.sessionId) ?? openCycle)
    : null;
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Header with back button + task title + status */}
      <header className="app__chat-header task-view__sub-header" style={{ padding: '12px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
        <div className="task-view__heading" style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
          <button className="settings-panel__back-btn" onClick={onBack} title={t('tasks.log.back')}>
            <BackIcon size={13} />
          </button>
          <div className="app__chat-header-info">
            <h3 className="app__chat-header-title" style={{ fontSize: 'var(--text-base)', margin: 0 }}>
              {t('tasks.log.title', { id: task.id, title: task.title })}
            </h3>
            <span className="app__chat-header-status" style={{ fontSize: 'var(--text-xs)' }}>
              <span
                className={`agent-status-dot agent-status-dot--active ${isActiveLike ? 'agent-status-dot--pulsing' : ''}`}
                style={task.status === 'reviewing' ? { background: '#a855f7' } : task.status === 'planning' ? { background: '#06b6d4' } : undefined}
              />
              {task.status === 'active'
                ? t('tasks.log.heartbeatActive')
                : task.status === 'planning'
                ? t('tasks.log.planning')
                : task.status === 'reviewing'
                ? t('tasks.log.reviewing', { round: reviewRound })
                : t('tasks.log.status', { status: t(`tasks.status.${task.status}`) })}
            </span>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          {onOpenChat && (
            <button
              className="confirm__btn"
              onClick={onOpenChat}
              title={t('tasks.log.openChatTitle')}
              style={{ padding: '3px 10px', fontSize: 'var(--text-xs)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
            >
              <ChatIcon size={12} /> {t('tasks.log.openChat')}
            </button>
          )}
          <button
            className="confirm__btn"
            onClick={() => setReading(true)}
            title={t('tasks.log.readTitle')}
            style={{ padding: '3px 10px', fontSize: 'var(--text-xs)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
          >
            <DocIcon size={12} /> {t('tasks.edit.objective')}
          </button>
          {task.status !== 'done' && (
            <button
              className="confirm__btn confirm__btn--primary"
              onClick={() => onToggleStatus(task)}
              title={isActiveLike ? t('tasks.log.pauseTitle') : t('tasks.log.activateTitle')}
              style={{ padding: '3px 10px', fontSize: 'var(--text-xs)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
            >
              {isActiveLike ? (
                <>
                  <PauseIcon size={12} /> {t('tasks.pause')}
                </>
              ) : (
                <>
                  <ActivateIcon size={12} /> {t('tasks.activate')}
                </>
              )}
            </button>
          )}
          <span
            className="task-table__badge"
            style={{ background: statusColor(task.status) }}
          >
            {t(`tasks.status.${task.status}`)}
          </span>
        </div>
      </header>

      {reading && <TaskTextDialog task={task} onEdit={onEdit} onClose={() => setReading(false)} />}

      {/* Body: checklist sidebar (left) + message thread (right) */}
      <div className="task-view__body">
        {/* Checklist sidebar; on a phone, a strip over the thread that opens at a tap. */}
        <aside className={`task-view__checklist${checklistShown ? '' : ' task-view__checklist--closed'}`}>
          {phone && (
            <button
              className="task-view__checklist-toggle"
              aria-label={t('tasks.checklist')}
              aria-expanded={checklistShown}
              onClick={() => setChecklistOpen(!checklistOpen)}
            >
              {checklistShown ? <ChevronDownIcon size={16} /> : <ChevronRightIcon size={16} />}
            </button>
          )}
          <div className="task-view__checklist-head">
            <h4 style={{ margin: 0, fontSize: 'var(--text-xs)', textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.6 }}>
              {t('tasks.checklist')}
            </h4>
            {totalCount > 0 && (
              <div style={{ fontSize: 'var(--text-xs)', opacity: 0.5, marginTop: '2px' }}>
                {t('tasks.log.progress', { done: completedCount, total: totalCount })}
              </div>
            )}
          </div>
          <div className="task-view__checklist-items">
            {totalCount === 0 ? (
              <span style={{ fontSize: 'var(--text-sm)', opacity: 0.4, padding: '8px 4px' }}>{t('tasks.log.noChecklist')}</span>
            ) : (
              (task.checklist || []).map((item) => {
                const isDone = item.status === 'done';
                const isInProgress = item.status === 'in_progress';
                return (
                  <label
                    key={item.id}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '6px',
                      fontSize: 'var(--text-sm)',
                      padding: '4px 6px',
                      borderRadius: '4px',
                      cursor: 'pointer',
                      textDecoration: isDone ? 'line-through' : 'none',
                      opacity: isDone ? 0.5 : 1,
                      background: isInProgress ? 'rgba(168,85,247,0.08)' : 'transparent',
                    }}
                    title={isInProgress ? t('tasks.checklistStatus.in_progress') : isDone ? t('tasks.checklistStatus.done') : t('tasks.checklistStatus.pending')}
                  >
                    <input
                      type="checkbox"
                      checked={isDone}
                      onChange={() => onToggleChecklistItem(task, item)}
                      style={{ marginTop: '2px', cursor: 'pointer', flexShrink: 0 }}
                    />
                    <span style={{ wordBreak: 'break-word' }}>{item.text}</span>
                  </label>
                );
              })
            )}
          </div>
        </aside>

        {/* Message thread */}
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          {liveCycle ? (
            <TaskCycleView
              key={liveCycle.sessionId}
              item={liveCycle}
              agentName={agents.find((a) => a.id === liveCycle.agentId)?.name}
              postMessage={postMessage}
              onBack={() => setOpenCycle(null)}
            />
          ) : taskMessages.length === 0 ? (
            <div className="messages messages--empty">{t('tasks.log.noMessages')}</div>
          ) : (
            <MessageList items={chatItems} sessionId={null} compact onOpenCycle={openCycleItem} />
          )}

          {task.status === 'done' && task.branch && !task.merged && !task.archived && !liveCycle && (
            <div className="task-view__request">
              <TaskRequest of={`/api/tasks/${encodeURIComponent(task.id)}`} request={task.request} mayTell />
            </div>
          )}

          {/* Messages queue for the next cycle; Stop is the Pause control. */}
          {/* Send stays available while the task is active (messages queue for
              the next cycle); Pause lives in the header. */}
          <Composer
            disabled={isSending}
            canAbort={false}
            onAbort={() => {}}
            onSend={async (text) => {
              if (!(await onSend(text))) setDraft(text);
            }}
            contextUsage={null}
            allowAttachments={false}
            value={draft}
            onValueChange={setDraft}
          />
        </div>
      </div>
    </div>
  );
}

/** The task's title and objective, to read. Escape and a click outside close it. */
function TaskTextDialog({ task, onEdit, onClose }: { task: Task; onEdit: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog
      ref={dialog}
      className="task-text"
      aria-label={t('tasks.edit.objectiveLabel')}
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="task-text__content">
        <h3 className="task-text__title">{t('tasks.log.title', { id: task.id, title: task.title })}</h3>
        <div className="task-text__body" tabIndex={0}>
          {task.objective.trim() ? <MarkdownText content={task.objective} /> : t('tasks.log.noObjective')}
        </div>
        <div className="app__confirm-buttons">
          <button className="app__confirm-btn" onClick={onEdit}>{t('tasks.list.editTask')}</button>
          <button className="app__confirm-btn" onClick={onClose}>{t('common.close')}</button>
        </div>
      </div>
    </dialog>
  );
}

// ---------------------------------------------------------------------------
// VIEW: EDIT (objective, checklist, status actions, branch info)
// ---------------------------------------------------------------------------

interface TaskEditViewProps {
  task: Task;
  agents: AgentSummary[];
  onBack: () => void;
  onToggleStatus: (t: Task) => void;
  onDiscardWorktree: (t: Task) => void;
  onArchiveToggle: (t: Task) => void;
  onDelete: (t: Task) => void;
  onToggleChecklistItem: (t: Task, item: ChecklistItem) => void;
  onSetAgent: (t: Task, role: 'developer' | 'planner' | 'reviewer', agentId: string) => void;
  onSetFlag: (t: Task, flag: 'planningEnabled' | 'reviewEnabled' | 'sddEnabled', value: boolean | null) => void;
  onSetMaxRun: (t: Task, value: number | null) => void;
  onSaveDetails: (t: Task, title: string, objective: string) => Promise<void>;
  onOpenLog: () => void;
  statusColor: (s: Task['status']) => string;
}

function TaskEditView({
  task,
  agents,
  onBack,
  onToggleStatus,
  onDiscardWorktree,
  onArchiveToggle,
  onDelete,
  onToggleChecklistItem,
  onSetAgent,
  onSetFlag,
  onSetMaxRun,
  onSaveDetails,
  onOpenLog,
  statusColor,
}: TaskEditViewProps) {
  const { t } = useTranslation();
  const isRunning = task.status === 'active' || task.status === 'reviewing' || task.status === 'planning';
  // Local draft, not save-on-blur: this view re-renders from a 3 s task poll,
  // so an uncontrolled input keyed on remote state would eat in-flight typing.
  const [draftTitle, setDraftTitle] = useState(task.title);
  const [draftObjective, setDraftObjective] = useState(task.objective);
  const [lastTaskId, setLastTaskId] = useState(task.id);
  const trimmedTitle = draftTitle.trim();
  const isDirty = trimmedTitle !== task.title.trim() || draftObjective.trim() !== task.objective.trim();
  // Re-seed the draft when switching tasks (task.id changes), or when the
  // stored values change from elsewhere (an agent rewrote them via the 3 s
  // poll) AND the user has no uncommitted local edits to lose. When the user
  // is actively editing (isDirty), we keep their draft so their typing isn't
  // wiped by a remote update landing mid-edit.
  useEffect(() => {
    if (task.id !== lastTaskId) {
      // Task switch: always re-seed, regardless of dirty state — the draft
      // belongs to the previous task, not this one.
      setDraftTitle(task.title);
      setDraftObjective(task.objective);
      setLastTaskId(task.id);
    } else if (!isDirty) {
      // Same task, values changed remotely, user isn't editing: adopt them.
      setDraftTitle(task.title);
      setDraftObjective(task.objective);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.id, task.title, task.objective]);
  const canSave = isDirty && trimmedTitle.length > 0;
  const resetDraft = () => {
    setDraftTitle(task.title);
    setDraftObjective(task.objective);
  };
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', height: '100%', overflowY: 'auto' }}>
      {/* Header with back button + title + status actions */}
      <div className="task-view__sub-header" style={{ padding: '12px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div className="task-view__heading" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <button className="settings-panel__back-btn" onClick={onBack} title={t('tasks.log.back')}>
            <BackIcon size={13} />
          </button>
          <h3 style={{ margin: 0, fontSize: 'var(--text-xl)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ opacity: 0.6 }}>{t('tasks.edit.taskId', { id: task.id })}</span>
            <input
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              aria-label={t('tasks.edit.taskTitle')}
              title={t('tasks.edit.taskTitle')}
              style={{
                background: 'var(--vscode-input-background, #252526)',
                color: 'var(--vscode-input-foreground)',
                border: '1px solid var(--vscode-input-border, #3c3c3c)',
                borderRadius: '4px',
                padding: '3px 6px',
                fontSize: 'var(--text-lg)',
                fontWeight: 700,
                outline: 'none',
                minWidth: '240px',
              }}
            />
          </h3>
          <span
            className="task-table__badge"
            style={{ background: statusColor(task.status) }}
          >
            {t(`tasks.status.${task.status}`)}
          </span>
        </div>
        <div style={{ display: 'inline-flex', gap: '6px' }}>
          <button
            className="confirm__btn"
            onClick={onOpenLog}
            title={t('tasks.edit.viewLogTitle')}
            style={{ padding: '3px 10px', fontSize: 'var(--text-xs)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
          >
            {t('tasks.edit.viewLog')}
          </button>
          {task.worktreePath && (
            <button
              className="confirm__btn"
              onClick={() => onDiscardWorktree(task)}
              title={t('tasks.edit.discardTitle', { branch: task.branch })}
              style={{ padding: '3px 10px', fontSize: 'var(--text-xs)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
            >
              <GitIcon size={12} /> {t('tasks.confirm.discardTitle')}
            </button>
          )}
          <button
            className="confirm__btn"
            onClick={() => onArchiveToggle(task)}
            title={task.archived ? t('tasks.edit.unarchiveTitle') : t('tasks.edit.archiveTitle')}
            style={{ padding: '3px 10px', fontSize: 'var(--text-xs)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
          >
            <ArchiveIcon size={12} /> {task.archived ? t('tasks.unarchive') : t('tasks.archive')}
          </button>
          <button
            className="confirm__btn confirm__btn--primary"
            onClick={() => onToggleStatus(task)}
            style={{ padding: '3px 10px', fontSize: 'var(--text-xs)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
          >
            {task.status === 'active' || task.status === 'reviewing' || task.status === 'planning' ? (
              <>
                <PauseIcon size={12} /> {t('tasks.pause')}
              </>
            ) : (
              <>
                <ActivateIcon size={12} /> {t('tasks.activate')}
              </>
            )}
          </button>
          <button
            className="confirm__btn"
            onClick={() => onDelete(task)}
            title={t('tasks.edit.deleteTitle')}
            style={{ padding: '3px 10px', fontSize: 'var(--text-xs)', display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#ef4444' }}
          >
            <DeleteIcon size={12} /> {t('common.delete')}
          </button>
        </div>
      </div>

      <div style={{ padding: '16px', maxWidth: '720px' }}>
        {task.branch && (
          <div style={{ marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '6px', fontSize: 'var(--text-sm)', opacity: 0.75 }}>
            <GitIcon size={12} />
            <code style={{ fontFamily: 'monospace' }}>{task.branch}</code>
            {!task.worktreePath && <span style={{ opacity: 0.6 }}>{t('tasks.edit.worktreeRemoved')}</span>}
          </div>
        )}

        <div style={{ marginBottom: '16px' }}>
          <h4 style={{ margin: '0 0 6px 0', fontSize: 'var(--text-xs)', textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.6 }}>
            {t('tasks.edit.objective')}
          </h4>
          <textarea
            value={draftObjective}
            onChange={(e) => setDraftObjective(e.target.value)}
            rows={6}
            aria-label={t('tasks.edit.objectiveLabel')}
            title={t('tasks.edit.objectiveTitle')}
            style={{
              width: '100%',
              boxSizing: 'border-box',
              fontSize: 'var(--text-md)',
              fontFamily: 'inherit',
              lineHeight: 1.5,
              background: 'var(--vscode-input-background, #252526)',
              color: 'var(--vscode-input-foreground)',
              border: '1px solid var(--vscode-input-border, #3c3c3c)',
              borderRadius: '6px',
              padding: '10px',
              outline: 'none',
              resize: 'vertical',
            }}
          />
          {isDirty && (
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginTop: '8px' }}>
              <button
                className="confirm__btn confirm__btn--primary"
                onClick={() => { void onSaveDetails(task, trimmedTitle, draftObjective.trim()); }}
                disabled={!canSave}
                title={canSave ? t('tasks.edit.saveTitle') : t('tasks.edit.titleEmpty')}
                style={{ padding: '3px 10px', fontSize: 'var(--text-xs)' }}
              >
                {t('common.save')}
              </button>
              <button className="confirm__btn" onClick={resetDraft} style={{ padding: '3px 10px', fontSize: 'var(--text-xs)' }}>
                {t('common.cancel')}
              </button>
              {isRunning && (
                <span style={{ fontSize: 'var(--text-xs)', opacity: 0.6 }}>{t('tasks.edit.nextCycle')}</span>
              )}
            </div>
          )}
        </div>

        <div style={{ marginBottom: '16px' }}>
          <h4 style={{ margin: '0 0 6px 0', fontSize: 'var(--text-xs)', textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.6 }}>
            {t('tasks.edit.agent')}
          </h4>
          <select
            value={task.agentId || ''}
            onChange={(e) => onSetAgent(task, 'developer', e.target.value)}
            disabled={isRunning}
            style={{
              background: 'var(--vscode-input-background, #252526)',
              color: 'var(--vscode-input-foreground)',
              border: '1px solid var(--vscode-input-border, #3c3c3c)',
              borderRadius: '4px',
              padding: '6px 8px',
              fontSize: 'var(--text-md)',
              outline: 'none',
              width: '100%',
              cursor: isRunning ? 'not-allowed' : 'pointer',
              opacity: isRunning ? 0.6 : 1,
            }}
            title={
              isRunning
                ? t('tasks.edit.agentPaused')
                : t('tasks.edit.agentTitle')
            }
          >
            <option value="">{t('tasks.projectDefault')}</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.provider})
              </option>
            ))}
          </select>
        </div>

        <div style={{ marginBottom: '16px' }}>
          <h4 style={{ margin: '0 0 6px 0', fontSize: 'var(--text-xs)', textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.6 }}>
            {t('tasks.edit.planner')}
          </h4>
          <select
            value={task.plannerAgentId || ''}
            onChange={(e) => onSetAgent(task, 'planner', e.target.value)}
            disabled={isRunning}
            style={{ background: 'var(--vscode-input-background, #252526)', color: 'var(--vscode-input-foreground)', border: '1px solid var(--vscode-input-border, #3c3c3c)', borderRadius: '4px', padding: '6px 8px', fontSize: 'var(--text-md)', outline: 'none', width: '100%', cursor: isRunning ? 'not-allowed' : 'pointer', opacity: isRunning ? 0.6 : 1 }}
            title={isRunning ? t('tasks.edit.plannerPaused') : t('tasks.edit.plannerTitle')}
          >
            <option value="">{t('tasks.projectDefault')}</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>{a.name} ({a.provider})</option>
            ))}
          </select>
        </div>

        <div style={{ marginBottom: '16px' }}>
          <h4 style={{ margin: '0 0 6px 0', fontSize: 'var(--text-xs)', textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.6 }}>
            {t('tasks.edit.reviewer')}
          </h4>
          <select
            value={task.reviewerAgentId || ''}
            onChange={(e) => onSetAgent(task, 'reviewer', e.target.value)}
            disabled={isRunning}
            style={{ background: 'var(--vscode-input-background, #252526)', color: 'var(--vscode-input-foreground)', border: '1px solid var(--vscode-input-border, #3c3c3c)', borderRadius: '4px', padding: '6px 8px', fontSize: 'var(--text-md)', outline: 'none', width: '100%', cursor: isRunning ? 'not-allowed' : 'pointer', opacity: isRunning ? 0.6 : 1 }}
            title={isRunning ? t('tasks.edit.reviewerPaused') : t('tasks.edit.reviewerTitle')}
          >
            <option value="">{t('tasks.projectDefault')}</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>{a.name} ({a.provider})</option>
            ))}
          </select>
        </div>

        <div style={{ marginBottom: '16px' }}>
          <h4 style={{ margin: '0 0 6px 0', fontSize: 'var(--text-xs)', textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.6 }}>
            {t('tasks.edit.phases')}
          </h4>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
            {(
              [
                { flag: 'planningEnabled' as const, label: t('tasks.edit.planningPhase'), value: task.planningEnabled },
                { flag: 'reviewEnabled' as const, label: t('tasks.edit.reviewPhase'), value: task.reviewEnabled },
                { flag: 'sddEnabled' as const, label: t('tasks.edit.sddPhase'), value: task.sddEnabled },
              ]
            ).map(({ flag, label, value }) => (
              <label key={flag} style={{ fontSize: 'var(--text-sm)', display: 'flex', flexDirection: 'column', gap: '4px', flex: 1 }}>
                {label}
                <select
                  value={value === true ? 'on' : value === false ? 'off' : 'inherit'}
                  onChange={(e) => onSetFlag(task, flag, e.target.value === 'inherit' ? null : e.target.value === 'on')}
                  style={{ background: 'var(--vscode-input-background, #252526)', color: 'var(--vscode-input-foreground)', border: '1px solid var(--vscode-input-border, #3c3c3c)', borderRadius: '4px', padding: '6px 8px', fontSize: 'var(--text-md)', outline: 'none' }}
                >
                  <option value="inherit">{t('tasks.projectDefault')}</option>
                  <option value="on">{t('common.on')}</option>
                  <option value="off">{t('common.off')}</option>
                </select>
              </label>
            ))}
          </div>
          <label style={{ fontSize: 'var(--text-sm)', display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '12px', maxWidth: '260px' }}>
            {t('tasks.edit.maxRun')}
            <input
              type="number"
              min={1}
              defaultValue={task.maxRunSeconds ?? ''}
              key={task.maxRunSeconds ?? 'default'}
              placeholder={t('tasks.projectDefault')}
              title={t('tasks.edit.maxRunTitle')}
              onBlur={(e) => {
                const raw = e.target.value.trim();
                const n = raw === '' ? null : parseInt(raw, 10);
                const next = n !== null && Number.isFinite(n) && n > 0 ? n : null;
                if (next !== (task.maxRunSeconds ?? null)) onSetMaxRun(task, next);
              }}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
              style={{ background: 'var(--vscode-input-background, #252526)', color: 'var(--vscode-input-foreground)', border: '1px solid var(--vscode-input-border, #3c3c3c)', borderRadius: '4px', padding: '6px 8px', fontSize: 'var(--text-md)', outline: 'none' }}
            />
          </label>
        </div>

        {task.status === 'blocked' && task.blockedReason && (
          <div
            style={{
              marginBottom: '16px',
              padding: '10px',
              background: 'rgba(239, 68, 68, 0.1)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              borderRadius: '6px',
              color: '#ef4444',
              fontSize: 'var(--text-md)',
            }}
          >
            <strong><WarningIcon size={13} /> {t('tasks.edit.blockedReason')}</strong>
            <p style={{ margin: '4px 0 0 0' }}>{blockedReasonText(task.blockedReason)}</p>
          </div>
        )}

        <div>
          <h4 style={{ margin: '0 0 8px 0', fontSize: 'var(--text-xs)', textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.6 }}>
            {t('tasks.checklist')}
          </h4>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {(task.checklist || []).map((item) => {
              const isDone = item.status === 'done';
              return (
                <label
                  key={item.id}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '8px',
                    fontSize: 'var(--text-md)',
                    padding: '6px 8px',
                    background: 'oklch(var(--ink) / 0.01)',
                    border: '1px solid oklch(var(--ink) / 0.03)',
                    borderRadius: '6px',
                    cursor: 'pointer',
                    textDecoration: isDone ? 'line-through' : 'none',
                    opacity: isDone ? 0.6 : 1,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={isDone}
                    onChange={() => onToggleChecklistItem(task, item)}
                    style={{ marginTop: '2px', cursor: 'pointer' }}
                  />
                  <span>{item.text}</span>
                </label>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}