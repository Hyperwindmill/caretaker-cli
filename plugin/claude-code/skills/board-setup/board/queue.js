// The queue: with Auto-run on, the app takes the next runnable task whenever it is free.
import { $, state, app, busy } from './state.js';
import { str, nextTask } from './rules.js';
import { saveSettings } from './data.js';
import { runCycle } from './cycle.js';

export const held = new Set(); // tasks the queue skips until the owner presses Run on them
export const pending = new Map(); // taskId -> the patch a cycle just wrote, until the snapshot shows it

// Called with every tasks snapshot: a patch the snapshot now shows is no longer pending.
export function settlePending() {
  for (const t of state.tasks) if (pending.has(t.id) && str(t.updatedAt) >= pending.get(t.id).updatedAt) pending.delete(t.id);
}
export function pump() {
  if (!app.autoRun || !app.canRun || !app.released) return;
  // One task per free slot. A cycle takes its slot before runCycle first waits, so each turn of
  // the loop sees the one before; a task that did not start ends the loop.
  for (;;) {
    const task = nextTask(state.tasks, state.projects, pending, held, busy());
    if (!task) return;
    runCycle(task.id, 0, task);
    if (!app.cycles.has(task.id)) return;
  }
}
export function renderAuto() {
  $('autoBtn').hidden = !app.canRun || state.screen !== 'tasks';
  $('autoBtn').textContent = app.autoRun ? 'Auto-run is on' : 'Auto-run is off';
  $('autoBtn').setAttribute('aria-pressed', String(app.autoRun));
  $('maxRow').hidden = $('autoBtn').hidden;
  if (document.activeElement !== $('maxCycles')) $('maxCycles').value = String(app.maxCycles);
}
export async function setAuto(on) {
  if (!app.db) return;
  try { await saveSettings({ autoRun: on }); }
  catch { $('actError').textContent = 'Auto-run was not saved. Try again.'; }
}
$('autoBtn').addEventListener('click', () => setAuto(!app.autoRun));
$('maxCycles').addEventListener('change', async () => {
  if (!app.db) return;
  try { await saveSettings({ maxCycles: Number($('maxCycles').value) }); }
  catch { $('actError').textContent = 'The limit was not saved. Try again.'; }
});
