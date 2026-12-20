// What every module of the page shares: the state read from the store, the app's own run state,
// and the small DOM and date helpers. No imports besides the rules, so it is always ready first.
//
// Data model (written by the master session and its cycle subagents, see the plugin's skills):
//   projects/<slug>   { name, dir, nextTaskSeq, executor?: 'claude-project', agentId?, plannerAgentId?, reviewerAgentId?, permissionMode?, planningEnabled?, reviewEnabled?, maxRunSeconds?, pushEnabled?, bootstrapCommands?: string[], teardownCommands?: string[] }
//                     (model?, plannerModel?, reviewerModel? from before agents: used while the project has no agent)
//   agents/<id>       { name, runner: 'claude'|'caretaker', model, caretakerAgent, prompt, updatedAt }
//   tasks/<slug>-<n>  { projectId, seq, title, objective, status, blockedReason?, archived?, cycleStartedAt?, branch?, worktreePath?, baseRef?, bootstrapped?, checklist: [{id, text, status}], createdAt, updatedAt }
//   settings/board    { autoRun, maxCycles? }   the installed app takes the next runnable tasks by itself, at most maxCycles at once
//   messages/<auto>   { taskId, type: 'handoff'|'plan'|'review'|'chat'|'system', role: 'assistant'|'user'|'system', content, agentLabel?, createdAt, n? }
//                     n: the message's number in its thread, given the first time a remote planner reads it (see orchestration-rules.js)
//   messages/c-<id>   { taskId, type: 'cycle', role: 'system', sessionId, cycleRole, runner, dir, cycleOutcome, agentLabel?, createdAt, endedAt?, ran?, tools? }
//                     one per cycle the app ran, as in Caretaker: the card on the thread that opens the cycle's transcript
// Everything read from the store is untrusted: it reaches the DOM through textContent, or, for
// Markdown bodies, through DOMPurify into a shadow root (plain text when the libraries are missing).
import { str, BASE_MODELS, busyNow } from './rules.js';

export const $ = (id) => document.getElementById(id);

// The board as the store shows it, and what the owner has open. screen: 'tasks', 'projects',
// 'agents' or 'orchestration'. editing / agentEditing / taskEditing: a project slug / agent id / task id, '' for a new one, null for none.
// cycleOpen: the cycle message whose transcript fills the pane, or null.
export const state = { projects: new Map(), agents: new Map(), tasks: [], selected: null, messages: [], showArchived: false, screen: 'tasks', editing: null, agentEditing: null, taskEditing: null, cycleOpen: null };

// The app's own state. One object, because modules cannot assign each other's variables.
export const app = {
  db: null, // the artifact database, once connected
  desktop: null, // the desktop API, in the installed app only
  canRun: false, // the installed app was allowed to run cycles
  cycles: new Map(), // the running cycles, by task id: { taskId, role, agentName, chain, startStatus, round, reviewOn, proc, startedAt, tools, result, model, why, timer, sessionId, events }
  discarding: '', // the task whose worktree is being discarded: no cycle starts meanwhile
  platform: 'linux', // the desktop API's os.platform(), read when the app starts
  autoRun: false, // settings/board.autoRun
  settings: {}, // settings/board as stored
  maxCycles: 2, // settings/board.maxCycles, defaulted and capped
  confirmed: false, // a read the store has answered in full, not a cached copy
  released: false, // the interrupted tasks are released: the queue may start
  models: [...BASE_MODELS],
  modelsRead: false,
  orch: { status: { state: 'off' }, messages: [] }, // remote orchestration, as the screen shows it (see orchestration.js)
  onScreen: null, // called at every change of screen
  caretaker: null, // the Caretaker installed on this computer: { agents: [{ name, model }] }, or null
};

export function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}
export function when(iso) {
  const d = new Date(str(iso));
  return isNaN(d) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
export function day(iso) {
  const d = new Date(str(iso));
  if (isNaN(d)) return '';
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(d) - start(new Date())) / 86400000);
  if (diff === 0 || diff === -1) return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(diff, 'day');
  return d.toLocaleDateString(undefined, { dateStyle: 'medium' });
}

// The running cycle whose session this is, or undefined.
export const liveCycle = (sessionId) => [...app.cycles.values()].find((c) => c.sessionId === sessionId);
// What the running cycles hold now (see rules.js).
export const busy = () => busyNow([...app.cycles.values()], app.maxCycles);
