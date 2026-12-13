// The cycle engine, in the installed app only. One cycle is one headless `claude -p` process in
// the project's directory. The app is the only writer: it hands the agent the task as text and
// writes back what the agent reports. What is said and decided lives in rules.js; this module
// launches, watches, stops and saves.
import { $, state, app } from './state.js';
import { str, clock, ROLES, roleAgent, isCaretaker, caretakerResult, cyclePrompt, cycleCommand, cycleEnd, reviewRound, runSeconds, slimEvent, transcriptPath } from './rules.js';
import { taskMessages, updateTask, addMessage, startCycleCard, endCycleCard, runningCycleCards } from './data.js';
import { renderDetail, renderCycleView } from './render.js';
import { pump, held, pending } from './queue.js';
import { setTray, notify } from './desktop.js';

// Runs the cycle the task's status calls for. `next` is the task as the previous cycle of the same
// Run left it: the snapshot with that write may not have arrived yet.
// ponytail: one cycle at a time for the whole app (`app.cycle`); a map by directory when cycles run in parallel.
export async function runCycle(taskId, chain = 0, next = null) {
  if (!app.canRun || app.cycle || !app.db) return;
  const task = next || state.tasks.find((t) => t.id === taskId);
  const role = task && ROLES[task.status];
  if (!role || task.archived === true) return;
  const project = state.projects.get(str(task.projectId)) || {};
  $('actError').textContent = '';
  if (!str(project.dir)) { $('actError').textContent = 'This project has no directory: set one in the project form.'; return; }
  const agent = roleAgent(role, project, state.agents);
  const cycle = { taskId, role, agentName: agent ? str(agent.name) : '', chain, startStatus: task.status, round: 1, reviewOn: project.reviewEnabled !== false, proc: null, startedAt: Date.now(), tools: 0, result: null, model: '', why: '', timer: null, sessionId: crypto.randomUUID(), events: [], saving: Promise.resolve() };
  app.cycle = cycle;
  renderDetail();
  try {
    if (!(await app.desktop.fs.exists(project.dir))) throw new Error(`The project directory does not exist: ${project.dir}`);
    const messages = await taskMessages(taskId);
    cycle.round = reviewRound(messages);
    const relay = isCaretaker(agent);
    const started = new Date().toISOString();
    const prompt = cyclePrompt(role, task, messages, cycle.round, agent, project);
    await app.desktop.fs.mkdir('~/.claude/caretaker-tasks/cycles', { recursive: true }).catch(() => {});
    keep(cycle, { type: 'prompt', text: prompt });
    await startCycleCard(cycle.sessionId, { taskId, type: 'cycle', role: 'system', sessionId: cycle.sessionId, cycleRole: role, runner: relay ? 'caretaker' : 'claude', dir: project.dir, cycleOutcome: 'running', agentLabel: cycle.agentName, content: '', createdAt: started });
    await updateTask(taskId, { cycleStartedAt: started });
    const proc = app.desktop.childProcess.spawn('bash', ['-lc', cycleCommand(role, project, agent, cycle.sessionId)], { cwd: project.dir });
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
        const now = app.cycle;
        if (!now || !event) continue;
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
    proc.on('error', (e) => finishCycle(String((e && e.message) || e)));
    proc.on('exit', (code) => finishCycle(code === 0 || (app.cycle && app.cycle.result) ? '' : `claude exited with code ${code}. ${errors}`.trim()));
    cycle.timer = setTimeout(() => stopCycle('timeout'), runSeconds(project) * 1000);
    await proc.stdin.write(prompt);
    await proc.stdin.end();
  } catch (e) {
    finishCycle(String((e && e.message) || e));
  }
  setTray();
}

// One more line of the cycle's transcript: in memory for the open view, and on disk for later.
// ponytail: one append per event, in order; batch them if a chatty cycle makes this slow.
function keep(cycle, event) {
  if (!event) return;
  cycle.events.push(event);
  cycle.saving = cycle.saving.then(() => app.desktop.fs.appendFile(transcriptPath(cycle.sessionId), `${JSON.stringify(event)}\n`, 'utf8')).catch(() => {});
  renderCycleView();
}

export function stopCycle(why) {
  const cycle = app.cycle;
  if (!cycle || cycle.why) return;
  cycle.why = why;
  if (cycle.proc) cycle.proc.kill('SIGTERM').catch(() => {});
  else finishCycle('');
}

async function finishCycle(error) {
  const done = app.cycle;
  if (!done || done.finishing) return;
  done.finishing = true;
  clearTimeout(done.timer);
  const task = state.tasks.find((t) => t.id === done.taskId);
  const end = cycleEnd(done, task, error, new Date().toISOString(), clock(Date.now() - done.startedAt));
  let saved = true;
  try {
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
  app.cycle = null;
  // The task goes on by itself to a standstill; then the queue, if it is on, takes the next one.
  if (saved && end.goOn && app.canRun) {
    runCycle(done.taskId, done.chain + 1, end.after);
    return;
  }
  notify(`Task ${done.taskId}`, end.broken ? (end.failed ? `The ${done.role}'s cycle failed` : 'Stopped') : `Now ${(end.after && end.after.status) || 'unchanged'}`);
  renderDetail();
  setTray();
  pump();
}

// A cycle dies with the app's window, so a task still marked as running when the app starts was
// interrupted: release it, once, when the first confirmed read arrives.
let recovered = false;
export async function releaseInterrupted() {
  if (recovered || !app.confirmed || !app.canRun || app.cycle) return;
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
