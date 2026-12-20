// What the owner sees and presses: the section navigation, the rail (tasks, projects or agents),
// the open task (header, buttons, checklist, objective), its thread and the composer.
import { $, el, when, day, state, app, liveCycle } from './state.js';
import { str, progress, clock, ROLES, activationStatus, cycleRunning, transcriptItems, parseTranscript, transcriptPath, toolSummary, OUTCOME_LABELS, UUID, isClaudeProject, projectBrief } from './rules.js';
import { md } from './markdown.js';
import { taskMessages, watchMessages, updateTask, addMessage } from './data.js';
import { openLink } from './platform.js';
import { runCycle, stopCycle, discardWorktree } from './cycle.js';
import { held } from './queue.js';
import { openProject } from './project-form.js';
import { openAgent } from './agents.js';
import { openTask } from './task-form.js';

const MARK = { pending: '', in_progress: '', done: '✓', skipped: '–' };
let stopThread = null;

export function setNet(text) { $('net').textContent = text; }
// The logo is a separate file of the artifact: without it the wordmark stands alone.
$('logo').addEventListener('error', () => { $('logo').hidden = true; });

// ---------- navigation: three screens of one page. The screen is the URL's hash, so a reload
// and a copied link keep it ("settings" and a few other names are reserved by claude.ai).
const SCREENS = ['tasks', 'projects', 'agents', 'orchestration'];
export function go(screen) {
  state.screen = SCREENS.includes(screen) ? screen : 'tasks';
  for (const a of $('nav').querySelectorAll('a')) {
    if (a.dataset.screen === state.screen) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  renderRail();
  renderDetail();
  if (app.onScreen) app.onScreen();
}
export function startNav() {
  const fromHash = () => go(location.hash.slice(1));
  addEventListener('hashchange', fromHash);
  // The click sets the screen itself: the hash is a convenience and may not be kept everywhere.
  for (const a of $('nav').querySelectorAll('a')) a.addEventListener('click', () => go(a.dataset.screen));
  fromHash();
}

const visibleTasks = () => state.tasks.filter((t) => state.showArchived || t.archived !== true);
// Keep the open task among the listed ones: an archived task leaves the view with the list,
// and the board opens on the task that moved last so it is never an empty shell.
export function keepSelection() {
  const visible = visibleTasks();
  if (visible.some((t) => t.id === state.selected)) return;
  const latest = [...visible].sort((a, b) => str(b.updatedAt).localeCompare(str(a.updatedAt)))[0];
  select(latest ? latest.id : null);
}

// A rail entry of the Projects and Agents screens: a title over one line of detail.
function entry(title, id, detail, current, onClick) {
  const btn = el('button', 'task');
  btn.type = 'button';
  if (current) btn.setAttribute('aria-current', 'true');
  const row = el('span', 'row stack');
  row.append(el('span', 'id', id), ...(detail ? [el('span', '', detail)] : []));
  btn.append(el('span', 'title', title), row);
  btn.addEventListener('click', onClick);
  const li = el('li');
  li.append(btn);
  return li;
}
function renderEntries(rail, tail, label, items, emptyText) {
  $('railEmpty').textContent = emptyText;
  $('railEmpty').hidden = items.length > 0;
  if (!items.length) return;
  const box = el('div', 'project');
  box.append(el('p', 'label', label));
  const list = el('ul');
  list.append(...items);
  box.append(list);
  rail.insertBefore(box, tail);
}

export function renderRail() {
  const rail = $('rail');
  rail.querySelectorAll('.project').forEach((n) => n.remove());
  const tail = $('railFoot');
  const archived = state.tasks.filter((t) => t.archived === true).length;
  $('newProject').hidden = state.screen !== 'projects';
  $('newTask').hidden = state.screen !== 'tasks' || state.projects.size === 0;
  $('newAgent').hidden = state.screen !== 'agents';
  $('autoBtn').hidden = !app.canRun || state.screen !== 'tasks';
  if (state.screen !== 'tasks') {
    $('showArchived').hidden = true;
    if (state.screen === 'orchestration') {
      // What the planner sent, newest first: the route, and what became of it.
      renderEntries(rail, tail, 'Messages', app.orch.messages.slice(0, 100).map((m) =>
        entry(`${m.method} ${m.path}`.trim() || '(malformed)', m.state === 'pending' ? 'waiting for you' : m.state === 'applying' ? 'applying' : `${m.status}${m.delivered ? '' : ', not yet answered'}`, when(m.receivedAt), false, () => {})), 'No messages from a planner yet.');
    } else if (state.screen === 'projects') {
      renderEntries(rail, tail, 'Projects', [...state.projects].sort((a, b) => a[0].localeCompare(b[0])).map(([slug, project]) =>
        entry(str(project.name) || slug, slug, str(project.dir), state.editing === slug, () => openProject(slug))), 'No projects yet. Add one below.');
    } else {
      renderEntries(rail, tail, 'Agents', [...state.agents].map(([id, agent]) => [id, agent, str(agent.name) || id]).sort((a, b) => a[2].localeCompare(b[2])).map(([id, agent, name]) =>
        entry(name, agent.runner === 'caretaker' ? `caretaker: ${str(agent.caretakerAgent)}` : str(agent.model) || 'default model', '', state.agentEditing === id, () => openAgent(id))), 'No agents yet. Add one below.');
    }
    return;
  }
  $('showArchived').hidden = archived === 0;
  $('showArchived').textContent = state.showArchived ? 'Hide archived' : `Show archived (${archived})`;
  $('showArchived').setAttribute('aria-pressed', String(state.showArchived));
  const visible = visibleTasks();
  $('railEmpty').textContent = state.projects.size ? 'No tasks yet. Ask the master session for one.' : 'No projects yet. Add one in Projects, then ask the master session for a task.';
  $('railEmpty').hidden = visible.length > 0;
  // Only projects with a task to show: the others are in Projects.
  const groups = new Map();
  for (const t of visible) {
    const key = str(t.projectId) || '(no project)';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  for (const [projectId, tasks] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
    const box = el('div', 'project');
    const project = state.projects.get(projectId);
    const head = el('p', 'label', project && str(project.name) ? project.name : projectId);
    if (project) {
      const edit = el('button', 'link', 'Edit');
      edit.type = 'button';
      edit.setAttribute('aria-label', `Edit project ${projectId}`);
      edit.addEventListener('click', () => { location.hash = 'projects'; go('projects'); openProject(projectId); });
      head.append(edit);
    }
    box.append(head);
    const list = el('ul');
    tasks.sort((a, b) => (Number(b.seq) || 0) - (Number(a.seq) || 0));
    for (const t of tasks) {
      const btn = el('button', t.archived === true ? 'task archived' : 'task');
      btn.type = 'button';
      if (t.id === state.selected) btn.setAttribute('aria-current', 'true');
      const badge = el('span', 'badge', str(t.status) || 'draft');
      badge.dataset.status = str(t.status);
      const row = el('span', 'row');
      const left = el('span', 'row');
      left.append(badge, el('span', 'id', t.id));
      // The app that runs the cycle marks the task in the store, so every viewer sees it.
      if (str(t.cycleStartedAt)) { const live = el('span', 'live', '●'); live.title = 'A cycle is running'; left.append(live); }
      row.append(left, el('span', '', progress(t)));
      btn.append(el('span', 'title', str(t.title) || '(untitled)'), row);
      btn.addEventListener('click', () => select(t.id));
      const li = el('li');
      li.append(btn);
      list.append(li);
    }
    box.append(list);
    rail.insertBefore(box, tail);
  }
}
$('showArchived').addEventListener('click', () => {
  state.showArchived = !state.showArchived;
  renderRail();
  keepSelection();
});

export function renderDetail() {
  const screen = state.screen;
  const t = screen === 'tasks' && state.taskEditing === null ? state.tasks.find((x) => x.id === state.selected) : null;
  const taskForm = screen === 'tasks' && state.taskEditing !== null;
  const form = taskForm || (screen === 'projects' && state.editing !== null) || (screen === 'agents' && state.agentEditing !== null);
  // An open cycle takes the whole pane, as in Caretaker; the task comes back with its Back button.
  const cycleOpen = screen === 'tasks' && t && state.cycleOpen && state.cycleOpen.taskId === t.id ? state.cycleOpen : null;
  $('cycleView').hidden = !cycleOpen;
  $('taskForm').hidden = !taskForm;
  $('projectForm').hidden = !(screen === 'projects' && state.editing !== null);
  $('agentForm').hidden = !(screen === 'agents' && state.agentEditing !== null);
  $('orchForm').hidden = screen !== 'orchestration';
  $('viewEmpty').textContent = screen === 'tasks' ? 'Select a task to see its checklist and handoff notes.'
    : screen === 'projects' ? 'Select a project to change it, or add one.' : 'Select an agent to change it, or add one. A project picks an agent for each role.';
  $('viewEmpty').hidden = form || !!t || screen === 'orchestration';
  $('head').hidden = !t || !!cycleOpen;
  $('body').hidden = !t || !!cycleOpen;
  $('blockedBox').hidden = !t || t.status !== 'blocked' || !str(t.blockedReason);
  if (!t) return;
  if (cycleOpen) { renderCycleView(); return; }
  $('tTitle').textContent = `Task #${t.id}: ${str(t.title) || '(untitled)'}`;
  $('tStatus').textContent = (str(t.status) || 'draft') + (t.archived === true ? ' · archived' : '');
  $('tStatus').dataset.status = str(t.status);
  renderActions(t);
  renderCycleLine();
  $('tProgress').textContent = progress(t);
  $('tUpdated').textContent = when(t.updatedAt) ? `Updated ${when(t.updatedAt)}` : '';
  $('tBranch').textContent = str(t.branch);
  $('tBranch').title = str(t.worktreePath) ? `Worktree: ${t.worktreePath}` : 'The worktree is gone; the branch stays.';
  $('tBlocked').textContent = str(t.blockedReason);
  if ($('tObjective').dataset.src !== str(t.objective)) {
    $('tObjective').dataset.src = str(t.objective);
    $('tObjective').replaceChildren(md(str(t.objective) || 'No objective written.'));
  }
  const list = $('checklist');
  list.replaceChildren();
  const items = Array.isArray(t.checklist) ? t.checklist : [];
  if (!items.length) list.append(el('li', 'empty', 'No checklist items.'));
  for (const item of items) {
    if (!item) continue;
    const li = el('li');
    li.dataset.item = str(item.status);
    const box = el('span', 'box', MARK[item.status] || '');
    box.setAttribute('aria-hidden', 'true');
    li.append(box, el('span', 'text', str(item.text)));
    li.title = str(item.status).replace('_', ' ');
    list.append(li);
  }
}

// The buttons change the task document itself: the board's state is the command. The master
// session reads the status before every cycle, so nothing needs to reach it directly.
const ACTIONS = {
  draft: [['Activate', { status: 'active' }, 'Activated', true]],
  paused: [['Activate', { status: 'active' }, 'Activated', true]],
  active: [['Pause', { status: 'paused' }, 'Paused']],
  planning: [['Pause', { status: 'paused' }, 'Paused']],
  reviewing: [['Pause', { status: 'paused' }, 'Paused']],
  blocked: [['Unblock', { status: 'active', blockedReason: '' }, 'Unblocked', true]],
};
function renderActions(t) {
  const box = $('actions');
  const running = app.cycles.has(t.id);
  const project = state.projects.get(str(t.projectId));
  const claude = isClaudeProject(project);
  const key = `${t.id}|${str(t.status)}|${t.archived === true}|${app.canRun}|${running}|${str(t.worktreePath)}|${str(t.cycleStartedAt)}|${claude}`;
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.replaceChildren();
  $('actError').textContent = '';
  const list = t.archived === true ? [] : [...(ACTIONS[str(t.status)] || [])];
  if (running) {
    const stop = el('button', 'act', 'Stop cycle');
    stop.type = 'button';
    stop.addEventListener('click', () => stopCycle(t.id, 'stopped'));
    box.append(stop);
  } else if (claude && t.archived !== true && ROLES[t.status]) {
    // A Claude Project works on this task: the board starts nothing, and hands over the brief its
    // role's cycle would get, read fresh at the press (messages and checklist may have moved).
    const copy = el('button', 'act primary', 'Copy brief for the project');
    copy.type = 'button';
    copy.title = 'Copies what a cycle of this task would be told, to paste into a thread of the Claude Project.';
    copy.addEventListener('click', async () => {
      $('actError').textContent = '';
      try {
        const now = state.tasks.find((x) => x.id === t.id) || t;
        await navigator.clipboard.writeText(projectBrief(now, await taskMessages(t.id), state.projects.get(str(now.projectId))));
        copy.textContent = 'Brief copied';
        setTimeout(() => { copy.textContent = 'Copy brief for the project'; }, 2000);
      } catch { $('actError').textContent = 'The brief was not copied: this page may not write to the clipboard here.'; }
    });
    box.append(copy);
  } else if (app.canRun && t.archived !== true && ROLES[t.status]) {
    const run = el('button', 'act primary', 'Run');
    run.type = 'button';
    // Other cycles may be running: Run says why when this one cannot start now.
    run.addEventListener('click', async () => {
      held.delete(t.id);
      $('actError').textContent = '';
      const why = await runCycle(t.id);
      if (why && state.selected === t.id) $('actError').textContent = why;
    });
    box.append(run);
  }
  // As in Caretaker: the worktree can go while the task waits; its branch stays.
  if (app.canRun && !running && str(t.worktreePath)) {
    const discard = el('button', 'act', 'Discard worktree');
    discard.type = 'button';
    discard.title = `Commits what is in the worktree and removes it. The branch ${str(t.branch)} stays.`;
    discard.addEventListener('click', async () => {
      discard.disabled = true;
      $('actError').textContent = '';
      const error = await discardWorktree(t.id);
      if (error) { $('actError').textContent = error; discard.disabled = false; }
    });
    box.append(discard);
  }
  // Changed only while no cycle runs on it, here or on another computer.
  if (t.archived !== true && !cycleRunning(t, running)) {
    const edit = el('button', 'act', 'Edit');
    edit.type = 'button';
    edit.addEventListener('click', () => openTask(t.id));
    box.append(edit);
  }
  list.push(t.archived === true ? ['Unarchive', { archived: false }, 'Unarchived'] : ['Archive', { archived: true }, 'Archived']);
  for (const [label, patch, verb, primary] of list) {
    const btn = el('button', primary ? 'act primary' : 'act', label);
    btn.type = 'button';
    btn.addEventListener('click', () => act(t.id, patch, verb));
    box.append(btn);
  }
}
async function act(taskId, patch, verb) {
  if (!app.db) return;
  const buttons = [...$('actions').querySelectorAll('button')];
  buttons.forEach((b) => { b.disabled = true; });
  $('actError').textContent = '';
  const now = new Date().toISOString();
  try {
    if (patch.status === 'active') {
      const task = state.tasks.find((t) => t.id === taskId) || {};
      const project = state.projects.get(str(task.projectId)) || {};
      if (project.planningEnabled !== false) patch = { ...patch, status: activationStatus(project, await taskMessages(taskId)) };
    }
    await updateTask(taskId, { ...patch, updatedAt: now });
    await addMessage({ taskId, type: 'system', role: 'system', content: `${verb} by the owner from the board.`, createdAt: now });
    // Pause is also the stop: a cycle running on this task is killed, as in Caretaker.
    if (patch.status === 'paused') stopCycle(taskId, 'paused');
  } catch (e) {
    $('actError').textContent = e && e.code === 'invalid_argument' ? 'You cannot change this board.' : 'Not saved. Try again.';
    buttons.forEach((b) => { b.disabled = false; });
  }
}

export function renderCycleLine() {
  const t = state.tasks.find((x) => x.id === state.selected);
  const cycle = t && app.cycles.get(t.id);
  let text = '';
  if (cycle) text = `${cycle.role[0].toUpperCase()}${cycle.role.slice(1)} running · ${clock(Date.now() - cycle.startedAt)} · ${cycle.tools} tool call${cycle.tools === 1 ? '' : 's'}`;
  else if (t && str(t.cycleStartedAt)) text = `Cycle running since ${when(t.cycleStartedAt)}`;
  if ($('tCycle').textContent !== text) $('tCycle').textContent = text;
}
setInterval(() => { renderCycleLine(); if (app.cycles.size && state.cycleOpen) drawCycle(); }, 1000);

// ---------- a cycle: its card on the thread, and its transcript in the whole pane
const roleName = (m) => { const role = str(m.cycleRole) || 'cycle'; return `${role[0].toUpperCase()}${role.slice(1)}`; };
function cycleCard(m) {
  const card = el('button', 'cycle');
  card.type = 'button';
  const outcome = str(m.cycleOutcome) || 'running';
  const badge = el('span', 'badge', OUTCOME_LABELS[outcome] || outcome);
  badge.dataset.outcome = outcome;
  const tools = Number(m.tools) || 0;
  const facts = [str(m.agentLabel), str(m.ran), tools ? `${tools} tool call${tools === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
  card.append(el('span', 'who', `${roleName(m)} cycle`), badge, el('span', '', facts), el('span', 'open', 'Open'));
  card.title = when(m.createdAt);
  card.addEventListener('click', () => openCycle(m));
  return card;
}
// What is read from disk for the open cycle, kept so a redraw does not read again.
let loaded = { sessionId: '', events: [], note: '' };
let drawn = '';
export async function openCycle(m) {
  state.cycleOpen = m;
  drawn = '';
  const live = liveCycle(m.sessionId);
  if (!live && loaded.sessionId !== m.sessionId) {
    loaded = { sessionId: m.sessionId, events: [], note: 'Reading the transcript…' };
    renderDetail();
    let note = '';
    let events = [];
    if (!app.desktop || !app.desktop.fs) note = 'The transcript is kept on the computer that ran the cycle: open the board as its installed app to read it.';
    else if (!UUID.test(str(m.sessionId))) note = 'This cycle has no transcript.';
    else {
      try { events = parseTranscript(await app.desktop.fs.readFile(transcriptPath(m.sessionId), 'utf8')); }
      catch (e) { note = /^EFBIG/.test(String(e && e.message)) ? 'The transcript is too large to show here.' : 'No transcript of this cycle on this computer.'; }
    }
    if (loaded.sessionId === m.sessionId) loaded = { sessionId: m.sessionId, events, note };
  }
  renderDetail();
}
function closeCycle() { state.cycleOpen = null; renderDetail(); renderThread(); }
$('cvBack').addEventListener('click', closeCycle);
$('cvCopy').addEventListener('click', async () => {
  const m = state.cycleOpen;
  if (!m) return;
  try { await navigator.clipboard.writeText(`cd ${JSON.stringify(str(m.dir))} && claude --resume ${m.sessionId}`); $('cvNote').textContent = 'Copied.'; }
  catch { $('cvNote').textContent = `claude --resume ${m.sessionId}`; }
});
// The app's window refuses a claude:// link, so the link goes to the system, which hands it to
// the Claude desktop app. The id is checked as a UUID: nothing else reaches the shell.
$('cvOpen').addEventListener('click', () => {
  const m = state.cycleOpen;
  if (!m || !UUID.test(str(m.sessionId)) || !app.desktop) return;
  $('cvNote').textContent = 'Opening in Claude…';
  openLink(`claude://resume?session=${m.sessionId}`).then((ok) => { $('cvNote').textContent = ok ? 'Sent to Claude.' : 'Could not open Claude.'; });
});
// Called on every event of the running cycle too, so it draws at most once per frame and only
// when something changed.
let frame = 0;
export function renderCycleView() {
  if (!state.cycleOpen || $('cycleView').hidden || frame) return;
  frame = requestAnimationFrame(() => { frame = 0; drawCycle(); });
}
function drawCycle() {
  // The card as the thread has it now: the outcome changes when the cycle ends.
  const m = state.messages.find((x) => x.type === 'cycle' && x.sessionId === (state.cycleOpen || {}).sessionId) || state.cycleOpen;
  if (!m || $('cycleView').hidden) return;
  const live = liveCycle(m.sessionId) || null;
  const outcome = str(m.cycleOutcome) || 'running';
  $('cvBack').textContent = `← Task #${m.taskId}`;
  $('cvTitle').textContent = `${roleName(m)} cycle`;
  $('cvOutcome').textContent = OUTCOME_LABELS[outcome] || outcome;
  $('cvOutcome').dataset.outcome = outcome;
  $('cvMeta').textContent = [str(m.agentLabel), when(m.createdAt), live ? clock(Date.now() - live.startedAt) : str(m.ran)].filter(Boolean).join(' · ');
  // A Claude Code cycle is a session of its own: it can be continued in a terminal or in Claude.
  const resumable = m.runner !== 'caretaker' && UUID.test(str(m.sessionId)) && !live;
  $('cvCopy').hidden = !resumable;
  $('cvOpen').hidden = !resumable || !app.canRun;
  const events = live ? live.events : loaded.sessionId === m.sessionId ? loaded.events : [];
  const note = live ? '' : loaded.sessionId === m.sessionId ? loaded.note : '';
  const key = `${m.sessionId}|${events.length}|${note}|${outcome}`;
  if (key === drawn) return;
  drawn = key;
  const box = $('cvBody');
  const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const open = new Set([...box.querySelectorAll('details[open]')].map((d) => d.dataset.n));
  box.replaceChildren();
  if (note) box.append(el('p', 'empty', note));
  transcriptItems(events).forEach((item, n) => {
    if (item.kind === 'text') {
      const bubble = el('div', 'bubble');
      const text = el('div', 'text');
      text.append(md(item.text));
      bubble.append(text);
      box.append(bubble);
      return;
    }
    if (item.kind === 'notice') { box.append(el('p', 'notice', item.text)); return; }
    // The prompt and the tool calls stay closed: their bodies are long, and are built only when opened.
    const details = el('details');
    details.dataset.n = String(n);
    if (item.error) details.dataset.error = '1';
    details.append(el('summary', '', item.kind === 'prompt' ? 'What the cycle was told' : `${toolSummary(item)}${item.done ? '' : ' …'}`));
    const fill = () => {
      if (details.querySelector('pre')) return;
      if (item.kind === 'prompt') details.append(el('pre', '', item.text));
      else details.append(el('pre', '', item.input), el('pre', '', item.done ? item.result || '(no output)' : 'Running…'));
    };
    details.addEventListener('toggle', () => { if (details.open) fill(); });
    if (open.has(details.dataset.n)) { details.open = true; fill(); }
    box.append(details);
  });
  if (live && !events.some((e) => e.type !== 'prompt')) box.append(el('p', 'empty', m.runner === 'caretaker' ? 'A Caretaker agent answers at the end of its cycle.' : 'Waiting for the agent…'));
  if (atEnd) box.scrollTop = box.scrollHeight;
}

function renderThread() {
  const box = $('thread');
  box.replaceChildren();
  if (!state.messages.length) box.append(el('p', 'empty', 'No handoff notes yet.'));
  let lastDay = '';
  for (const m of state.messages) {
    const d = day(m.createdAt);
    if (d && d !== lastDay) { box.append(el('div', 'day', d)); lastDay = d; }
    if (m.type === 'cycle') { box.append(cycleCard(m)); continue; }
    if (m.role === 'system') {
      const note = el('p', 'notice', str(m.content));
      note.title = when(m.createdAt);
      box.append(note);
      continue;
    }
    const bubble = el('div', m.role === 'user' ? 'bubble user' : 'bubble');
    const head = el('div', 'head');
    const label = m.role === 'user' ? 'User' : str(m.agentLabel) || 'Agent';
    const time = new Date(str(m.createdAt));
    head.append(el('span', 'role', label), el('span', 'time', isNaN(time) ? '' : time.toLocaleTimeString(undefined, { timeStyle: 'short' })));
    const text = el('div', 'text');
    text.append(md(str(m.content)));
    bubble.append(head, text);
    box.append(bubble);
  }
  box.scrollTop = box.scrollHeight;
}

export function select(id) {
  if (state.selected === id && state.taskEditing === null) return;
  state.taskEditing = null;
  state.selected = id;
  state.messages = [];
  state.cycleOpen = null;
  let fresh = true; // the first messages of this opening
  if (stopThread) stopThread();
  stopThread = null;
  renderRail();
  renderDetail();
  renderThread();
  if (!app.db || !id) return;
  // One subscription per selected task; re-subscribed only when the selection changes.
  stopThread = watchMessages(id, (messages) => {
    state.messages = messages;
    renderThread();
    // A task whose latest cycle is running opens on that cycle, once, as in Caretaker.
    const last = messages.filter((m) => m.type === 'cycle').pop();
    if (fresh && last && liveCycle(last.sessionId)) openCycle(last);
    fresh = false;
    renderCycleView();
  }, (e) => setNet(`Thread unavailable (${e.code}).`));
}

$('composer').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const content = $('draft').value.trim();
  if (!content || !app.db || !state.selected) return;
  $('send').disabled = true;
  $('sendError').textContent = '';
  try {
    await addMessage({ taskId: state.selected, type: 'chat', role: 'user', content, createdAt: new Date().toISOString() });
    $('draft').value = '';
  } catch (e) {
    $('sendError').textContent = e && e.code === 'invalid_argument' ? 'You cannot write to this board.' : 'Not saved. Try again.';
  }
  $('send').disabled = false;
});
