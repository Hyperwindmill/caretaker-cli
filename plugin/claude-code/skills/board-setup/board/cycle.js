// The cycle engine, in the installed app only. One cycle is one headless `claude -p` process in
// the project's directory. The app is the only writer: it hands the agent the task as text and
// writes back what the agent reports. What is said and decided lives in rules.js; this module
// launches, watches, stops and saves.
import { $, state, app, busy } from './state.js';
import { str, clock, ROLES, roleAgent, isCaretaker, caretakerResult, cyclePrompt, cycleCommand, cycleEnd, reviewRound, runSeconds, slimEvent, transcriptPath, gitEnd, bootstrapError, teardownNote, runBlock, holdDir, dockerImage, dockerBlock, teardownSkipped, DOCKER_HOOK_PATH, DOCKER_HOOK_SCRIPT } from './rules.js';
import { taskMessages, updateTask, addMessage, startCycleCard, endCycleCard, runningCycleCards } from './data.js';
import { renderDetail, renderCycleView } from './render.js';
import { prepareWork, bootstrap, teardown, commitWip, pushBranch, removeWorktree, taskDir, gitCommonDir } from './git.js';
import { ensureContainer, reviveContainer, removeContainer } from './docker.js';
import { pump, held, pending } from './queue.js';
import { setTray, notify } from './desktop.js';
import { start, installed } from './platform.js';

// Runs the cycle the task's status calls for. `next` is the task as the previous cycle of the same
// Run left it: the snapshot with that write may not have arrived yet.
// Several cycles run at once (`app.cycles`, by task id): what may start is runBlock in rules.js.
// Resolves to why the cycle did not start, or '' once it is started or over.
// ponytail: git commands of different tasks in one repository are not serialized; a lock around
// `worktree add` and `worktree remove` if git ever reports a lock held.
export async function runCycle(taskId, chain = 0, next = null) {
  if (!app.canRun || !app.db) return '';
  let task = next || state.tasks.find((t) => t.id === taskId);
  const role = task && ROLES[task.status];
  if (!role || task.archived === true) return '';
  const project = state.projects.get(str(task.projectId)) || {};
  // A Claude Project's task is refused here, before anything else: runBlock says why.
  const blocked = runBlock(task, project, busy());
  if (blocked) return blocked;
  if (!str(project.dir)) return 'This project has no directory: set one in the project form.';
  if (app.discarding === taskId) return 'Its worktree is being discarded.';
  const agent = roleAgent(role, project, state.agents);
  const cycle = { taskId, role, agentName: agent ? str(agent.name) : '', chain, startStatus: task.status, round: 1, reviewOn: project.reviewEnabled !== false, proc: null, startedAt: Date.now(), tools: 0, result: null, model: '', why: '', timer: null, sessionId: crypto.randomUUID(), events: [], saving: Promise.resolve(), dir: holdDir(task, project), worktree: '', gitFields: null, container: '' };
  app.cycles.set(taskId, cycle);
  renderDetail();
  try {
    if (!(await app.desktop.fs.exists(project.dir))) throw new Error(`The project directory does not exist: ${project.dir}`);
    const refused = dockerBlock(role, agent, project);
    if (refused) throw new Error(refused);
    // In a git repository the task works in a worktree of its own, on its own branch.
    cycle.preparing = true;
    const work = await prepareWork(task, project);
    cycle.dir = work.dir;
    cycle.worktree = work.worktree;
    if (work.fields) {
      cycle.gitFields = work.fields;
      task = { ...task, ...work.fields };
      await updateTask(taskId, work.fields);
    }
    // A project with a Docker image: the task's container, before anything runs in the worktree.
    if (work.worktree && dockerImage(project)) {
      cycle.container = await ensureContainer(task, project, work.worktree, await gitCommonDir(work.worktree), work.dir);
      if (str(task.dockerContainer) !== cycle.container) {
        cycle.gitFields = { ...cycle.gitFields, dockerContainer: cycle.container };
        task = { ...task, dockerContainer: cycle.container };
        await updateTask(taskId, { dockerContainer: cycle.container });
      }
    }
    // Bootstrap is due in a new worktree, and again after one that failed.
    if (work.worktree && (work.created || task.bootstrapped !== true)) {
      const failed = await bootstrap(work.dir, project, cycle.container);
      if (failed) { await updateTask(taskId, { bootstrapped: false }).catch(() => {}); throw new Error(bootstrapError(failed)); }
      await updateTask(taskId, { bootstrapped: true });
    }
    cycle.preparing = false;
    pump(); // the project's directory is free again: a sibling task may start
    // Stopped while the worktree was being made ready: nothing was started.
    if (cycle.why) { finishCycle(cycle, ''); return ''; }
    const messages = await taskMessages(taskId);
    cycle.round = reviewRound(messages);
    const relay = isCaretaker(agent);
    const started = new Date().toISOString();
    const prompt = cyclePrompt(role, task, messages, cycle.round, agent, project);
    await app.desktop.fs.mkdir('~/.claude/caretaker-tasks/cycles', { recursive: true }).catch(() => {});
    keep(cycle, { type: 'prompt', text: prompt });
    await startCycleCard(cycle.sessionId, { taskId, type: 'cycle', role: 'system', sessionId: cycle.sessionId, cycleRole: role, runner: relay ? 'caretaker' : 'claude', dir: cycle.dir, cycleOutcome: 'running', agentLabel: cycle.agentName, content: '', createdAt: started });
    await updateTask(taskId, { cycleStartedAt: started });
    // A Claude Code developer in a container: its hook script, written anew (the app may be newer
    // than the file), and node to run it. ponytail: the hook needs node on the PATH; a hook that
    // needs nothing if a Claude Code without node ever has to work here.
    let docker = null;
    if (cycle.container) {
      const hook = `${str(await app.desktop.os.homedir()).replace(/[\\/]+$/, '')}/${DOCKER_HOOK_PATH}`;
      if (role === 'developer' && !relay) {
        if (!(await installed('node'))) throw new Error('This project runs its tasks in Docker, and a Claude Code developer needs `node` on this computer to send its commands into the container. Install Node.js, or pick a Caretaker agent as developer.');
        await app.desktop.fs.rm(hook, { force: true }).catch(() => {});
        await app.desktop.fs.appendFile(hook, DOCKER_HOOK_SCRIPT, 'utf8');
      }
      docker = { name: cycle.container, dir: cycle.dir, hook };
    }
    const command = cycleCommand(role, project, agent, cycle.sessionId, docker);
    const proc = await start(command.cmd, command.args, cycle.dir);
    cycle.proc = proc;
    if (relay) cycle.model = str(((app.caretaker ? app.caretaker.agents : []).find((a) => a.name === agent.caretakerAgent) || {}).model) || 'caretaker';
    let buffer = '';
    let errors = '';
    proc.stdout.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const text of lines) {
        let event = null;
        try { event = JSON.parse(text); } catch { continue; }
        const now = cycle;
        if (now.finishing || !event) continue;
        keep(now, slimEvent(event, relay));
        if (relay) {
          // Caretaker prints one final blob, no stream.
          if (typeof event.text === 'string') { now.result = caretakerResult(event); now.tools = Number(event.toolCalls) || 0; }
          continue;
        }
        if (event.type === 'system' && event.subtype === 'init') now.model = str(event.model);
        if (event.type === 'assistant') now.tools += ((event.message && event.message.content) || []).filter((b) => b && b.type === 'tool_use' && b.name !== 'StructuredOutput').length;
        if (event.type === 'result') now.result = event;
      }
    });
    proc.stderr.on('data', (chunk) => { errors = (errors + chunk).slice(-2000); });
    proc.on('error', (e) => finishCycle(cycle, String((e && e.message) || e)));
    proc.on('exit', (code) => finishCycle(cycle, code === 0 || cycle.result ? '' : `claude exited with code ${code}. ${errors}`.trim()));
    cycle.timer = setTimeout(() => stopCycle(taskId, 'timeout'), runSeconds(project) * 1000);
    await proc.stdin.write(prompt);
    await proc.stdin.end();
  } catch (e) {
    finishCycle(cycle, String((e && e.message) || e));
  }
  setTray();
  return '';
}

// One more line of the cycle's transcript: in memory for the open view, and on disk for later.
// ponytail: one append per event, in order; batch them if a chatty cycle makes this slow.
function keep(cycle, event) {
  if (!event) return;
  cycle.events.push(event);
  cycle.saving = cycle.saving.then(() => app.desktop.fs.appendFile(transcriptPath(cycle.sessionId), `${JSON.stringify(event)}\n`, 'utf8')).catch(() => {});
  renderCycleView();
}

export function stopCycle(taskId, why) {
  const cycle = app.cycles.get(taskId);
  if (!cycle || cycle.why) return;
  cycle.why = why;
  if (cycle.proc) cycle.proc.kill('SIGTERM').catch(() => {});
  else if (!cycle.preparing) finishCycle(cycle, ''); // while the worktree is made ready, runCycle sees `why` and ends
}

async function finishCycle(done, error) {
  if (app.cycles.get(done.taskId) !== done || done.finishing) return;
  done.finishing = true;
  clearTimeout(done.timer);
  // The snapshot with the worktree's fields may not have arrived yet, nor the one with what the
  // previous cycle of the same Run wrote: a cycle that fails at once would find the old status
  // and leave the task where it was.
  const seen = state.tasks.find((t) => t.id === done.taskId);
  const task = seen ? { ...seen, ...pending.get(done.taskId), ...done.gitFields } : seen;
  let end = cycleEnd(done, task, error, new Date().toISOString(), clock(Date.now() - done.startedAt));
  const notes = [];
  if (done.worktree && task) end = await settleGit(done, task, end, notes);
  let saved = true;
  try {
    for (const content of notes) await addMessage({ taskId: done.taskId, type: 'system', role: 'system', content: content.slice(0, 100000), createdAt: new Date().toISOString() });
    await endCycleCard(done.sessionId, end.card).catch(() => {}); // a cycle that failed before its card was written has none
    await addMessage(end.message);
    await updateTask(done.taskId, end.patch);
    pending.set(done.taskId, end.patch);
  } catch (e) {
    saved = false;
    $('actError').textContent = `The cycle ended but its result was not saved (${(e && e.code) || 'error'}).`;
  }
  // Stopped by hand, or not saved: the queue leaves this task alone until the owner presses Run.
  if (!saved || done.why === 'stopped') held.add(done.taskId);
  app.cycles.delete(done.taskId);
  // The task goes on by itself to a standstill; then the queue, if it is on, takes the next one.
  if (saved && end.goOn && app.canRun) {
    // Refused (the limit was lowered, say): the task waits like any other.
    runCycle(done.taskId, done.chain + 1, end.after).then((why) => { if (why) { renderDetail(); setTray(); pump(); } });
    return;
  }
  notify(`Task ${done.taskId}`, end.broken ? (end.failed ? `The ${done.role}'s cycle failed` : 'Stopped') : `Now ${(end.after && end.after.status) || 'unchanged'}`);
  renderDetail();
  setTray();
  pump();
}

// After a cycle in a worktree: commit what it left, push when the project says so, and when the
// task is done release the worktree (teardown commands, then removal; the branch stays). The
// order is Caretaker's: the push gates `done`, and a task that is not done keeps its worktree.
async function settleGit(done, task, end, notes) {
  const project = state.projects.get(str(task.projectId)) || {};
  const git = { commitError: '', pushError: '' };
  try { await commitWip(done.worktree, task); } catch (e) { git.commitError = String((e && e.message) || e); }
  if (!git.commitError && project.pushEnabled === true) {
    try { await pushBranch(done.worktree, str(task.branch)); } catch (e) { git.pushError = String((e && e.message) || e); }
  }
  const out = gitEnd(end, git);
  notes.push(...out.notes);
  if (out.finalize) {
    notes.push(...(await releaseWorktree(done.worktree, done.dir, project, str(task.dockerContainer))));
    out.patch = { ...out.patch, worktreePath: '', bootstrapped: false, dockerContainer: '' };
    if (out.after) out.after = { ...out.after, worktreePath: '', bootstrapped: false, dockerContainer: '' };
  }
  return out;
}
// Teardown, the task's container, then removal. Returns the notes for the thread. A task with a
// container has its teardown there or not at all: the project chose isolation, so nothing of it
// runs on this computer.
async function releaseWorktree(worktree, dir, project, container) {
  const notes = [];
  const dead = container ? await reviveContainer(container) : '';
  if (dead) notes.push(teardownSkipped(container, dead));
  else {
    const { failures, total } = await teardown(dir, project, container);
    if (failures.length) notes.push(teardownNote(failures, total));
  }
  await removeContainer(container);
  await removeWorktree(worktree);
  return notes;
}

// The owner's Discard worktree: commit what is there, push when the project pushes (a failed push
// stops here, so unpushed work never loses its worktree), teardown, remove. The branch stays, and
// the next cycle makes a new worktree from it. Returns an error text, or ''.
export async function discardWorktree(taskId) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task || !str(task.worktreePath) || !app.canRun) return '';
  if (app.discarding) return 'Another worktree is being discarded: try again in a moment.';
  if (app.cycles.has(taskId)) return 'Stop the cycle first.';
  const project = state.projects.get(str(task.projectId)) || {};
  const worktree = str(task.worktreePath);
  app.discarding = taskId;
  try {
    if (await app.desktop.fs.exists(worktree)) {
      await commitWip(worktree, task);
      if (project.pushEnabled === true) await pushBranch(worktree, str(task.branch));
      for (const content of await releaseWorktree(worktree, await taskDir(task, project), project, str(task.dockerContainer))) await addMessage({ taskId, type: 'system', role: 'system', content, createdAt: new Date().toISOString() });
    }
    const now = new Date().toISOString();
    await updateTask(taskId, { worktreePath: '', bootstrapped: false, dockerContainer: '', updatedAt: now });
    await addMessage({ taskId, type: 'system', role: 'system', content: `Worktree discarded by the owner from the board. The branch \`${str(task.branch)}\` stays.`, createdAt: now });
    return '';
  } catch (e) {
    return `The worktree was kept: ${String((e && e.message) || e).slice(0, 300)}`;
  } finally {
    app.discarding = '';
    pump();
  }
}

// A cycle dies with the app's window, so a task still marked as running when the app starts was
// interrupted: release it, once, when the first confirmed read arrives.
let recovered = false;
export async function releaseInterrupted() {
  if (recovered || !app.confirmed || !app.canRun || app.cycles.size) return;
  recovered = true;
  const now = new Date().toISOString();
  try { for (const id of await runningCycleCards()) await endCycleCard(id, { cycleOutcome: 'aborted', endedAt: now }); } catch { /* the cards stay as they are */ }
  for (const t of state.tasks.filter((x) => str(x.cycleStartedAt))) {
    try {
      await updateTask(t.id, { cycleStartedAt: '' });
      await addMessage({ taskId: t.id, type: 'system', role: 'system', content: 'The cycle that was running was interrupted: the app was closed.', createdAt: now });
    } catch { /* the next start tries again */ }
  }
  app.released = true;
  pump();
}
