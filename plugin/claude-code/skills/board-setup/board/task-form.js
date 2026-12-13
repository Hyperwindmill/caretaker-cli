// New task and Edit task, on the board itself: what the master session would write, without a
// Claude session to spend on it. A task is changed only while no cycle runs on it.
import { $, state, app } from './state.js';
import { str, activationStatus, checklistText, checklistFromText, nextSeq, cycleRunning } from './rules.js';
import { getDoc, setDoc, updateDoc, addMessage } from './data.js';
import { renderRail, renderDetail, select } from './render.js';

const MAX_TITLE = 200;

// '' opens a new task, a task id opens that task.
export function openTask(id) {
  const task = id ? state.tasks.find((t) => t.id === id) : null;
  if (id && !task) return;
  state.taskEditing = id;
  $('tfTitle').textContent = id ? `Edit task #${id}` : 'New task';
  const projects = [...state.projects].sort((a, b) => a[0].localeCompare(b[0]));
  const keep = task ? str(task.projectId) : $('kProject').value || str((state.tasks.find((t) => t.id === state.selected) || {}).projectId);
  $('kProject').replaceChildren(...projects.map(([slug, p]) => new Option(str(p.name) ? `${p.name} (${slug})` : slug, slug)));
  if (state.projects.has(keep)) $('kProject').value = keep;
  $('kProjectRow').hidden = !!id;
  $('kStartRow').hidden = !!id;
  $('kStart').checked = false;
  $('kTitle').value = task ? str(task.title) : '';
  $('kObjective').value = task ? str(task.objective) : '';
  $('kChecklist').value = task ? checklistText(task.checklist) : '';
  $('kError').textContent = '';
  $('kSave').textContent = id ? 'Save task' : 'Create task';
  renderRail();
  renderDetail();
  $('kTitle').focus();
}
export function closeTask() {
  state.taskEditing = null;
  renderRail();
  renderDetail();
}
$('newTask').addEventListener('click', () => openTask(''));
$('kCancel').addEventListener('click', closeTask);

$('taskForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (!app.db) return;
  const id = state.taskEditing;
  const fail = (text) => { $('kError').textContent = text; };
  const title = $('kTitle').value.trim();
  if (!title) return fail('Give the task a title.');
  if (title.length > MAX_TITLE) return fail(`The title is at most ${MAX_TITLE} characters.`);
  const objective = $('kObjective').value.trim();
  $('kSave').disabled = true;
  fail('');
  const now = new Date().toISOString();
  try {
    if (id) {
      const task = state.tasks.find((t) => t.id === id);
      if (!task) throw new Error('gone');
      if (cycleRunning(task, app.cycles.has(id))) { $('kSave').disabled = false; return fail('A cycle is running on this task: change it once the cycle ends.'); }
      const checklist = checklistFromText($('kChecklist').value, task.checklist);
      const changed = [title !== str(task.title) && 'title', objective !== str(task.objective) && 'objective', checklistText(checklist) !== checklistText(task.checklist) && 'checklist'].filter(Boolean);
      if (changed.length) {
        await updateDoc(`tasks/${id}`, { title, objective, checklist, updatedAt: now });
        await addMessage({ taskId: id, type: 'system', role: 'system', content: `The owner changed the ${changed.length > 1 ? `${changed.slice(0, -1).join(', ')} and ${changed.at(-1)}` : changed[0]} from the board.`, createdAt: now });
      }
      closeTask();
    } else {
      const slug = $('kProject').value;
      const project = slug ? await getDoc(`projects/${slug}`) : null;
      if (!project) { $('kSave').disabled = false; return fail('Pick a project.'); }
      const seq = nextSeq(project, state.tasks.filter((t) => str(t.projectId) === slug));
      const taskId = `${slug}-${seq}`;
      if (await getDoc(`tasks/${taskId}`)) { $('kSave').disabled = false; return fail(`Task ${taskId} already exists. Try again in a moment.`); }
      await updateDoc(`projects/${slug}`, { nextTaskSeq: seq + 1 });
      await setDoc(`tasks/${taskId}`, { projectId: slug, seq, title, objective, status: $('kStart').checked ? activationStatus(project, []) : 'draft', blockedReason: '', cycleStartedAt: '', checklist: checklistFromText($('kChecklist').value, []), createdAt: now, updatedAt: now });
      await addMessage({ taskId, type: 'system', role: 'system', content: 'Created by the owner from the board.', createdAt: now });
      state.taskEditing = null;
      select(taskId);
    }
  } catch (e) {
    fail(e && e.code === 'invalid_argument' ? 'You cannot change this board.' : 'Not saved. Try again.');
  }
  $('kSave').disabled = false;
});
