// The queue: with Auto-run on, the app takes the next runnable task whenever it is free.
import { $, state, app } from './state.js';
import { str, nextTask } from './rules.js';
import { saveAutoRun } from './data.js';
import { runCycle } from './cycle.js';

export const held = new Set(); // tasks the queue skips until the owner presses Run on them
export const pending = new Map(); // taskId -> the patch a cycle just wrote, until the snapshot shows it

// Called with every tasks snapshot: a patch the snapshot now shows is no longer pending.
export function settlePending() {
  for (const t of state.tasks) if (pending.has(t.id) && str(t.updatedAt) >= pending.get(t.id).updatedAt) pending.delete(t.id);
}
export function pump() {
  if (!app.autoRun || !app.canRun || app.cycle || !app.released) return;
  const task = nextTask(state.tasks, state.projects, pending, held);
  if (task) runCycle(task.id, 0, task);
}
export function renderAuto() {
  $('autoBtn').hidden = !app.canRun || state.screen !== 'tasks';
  $('autoBtn').textContent = app.autoRun ? 'Auto-run is on' : 'Auto-run is off';
  $('autoBtn').setAttribute('aria-pressed', String(app.autoRun));
}
export async function setAuto(on) {
  if (!app.db) return;
  try { await saveAutoRun(on); }
  catch { $('actError').textContent = 'Auto-run was not saved. Try again.'; }
}
$('autoBtn').addEventListener('click', () => setAuto(!app.autoRun));
