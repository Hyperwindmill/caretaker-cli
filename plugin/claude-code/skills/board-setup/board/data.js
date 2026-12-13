// The artifact database: the one module that talks to it. Subscriptions fill `state`; the
// callers decide what to draw. Writes are single documents, only the fields that change.
import { state, app } from './state.js';
import { byCreated, maxCycles } from './rules.js';

// Connects and subscribes. `on`: { net(text), projects(), agents(), tasks(live), settings() }, called after
// `state` / `app.autoRun` are updated; `live` is true when the store itself answered, not a cache.
export async function connect(on) {
  const slow = setTimeout(() => on.net('The board data cannot be reached yet.'), 10000);
  app.db = window.claude ? await window.claude.use('db') : null;
  if (!app.db) { clearTimeout(slow); on.net('Board data is not available in this view.'); return; }
  const fail = (e) => { clearTimeout(slow); on.net(`Board data unavailable (${e.code}).`); };
  app.db.collection('projects').onSnapshot((snap) => {
    state.projects = new Map(snap.docs.map((d) => [d.id, d.data() || {}]));
    on.projects();
  }, fail);
  app.db.collection('agents').onSnapshot((snap) => {
    state.agents = new Map(snap.docs.map((d) => [d.id, d.data() || {}]));
    on.agents();
  }, () => {});
  app.db.collection('tasks').onSnapshot((snap) => {
    state.tasks = snap.docs.map((d) => ({ ...(d.data() || {}), id: d.id }));
    const live = !snap.metadata.fromCache;
    if (live) { clearTimeout(slow); on.net('Live'); }
    on.tasks(live);
  }, fail);
  app.db.collection('settings').onSnapshot((snap) => {
    const board = snap.docs.find((d) => d.id === 'board');
    app.settings = (board && board.data()) || {};
    app.autoRun = app.settings.autoRun === true;
    app.maxCycles = maxCycles(app.settings);
    on.settings();
  }, () => {});
}

// A task's messages, oldest first: read once, or followed until the returned function is called.
export async function taskMessages(taskId) {
  const snap = await app.db.collection('messages').where('taskId', '==', taskId).get();
  return snap.docs.map((d) => d.data() || {}).sort(byCreated);
}
export function watchMessages(taskId, onMessages, onError) {
  return app.db.collection('messages').where('taskId', '==', taskId).onSnapshot((snap) => onMessages(snap.docs.map((d) => d.data() || {}).sort(byCreated)), onError);
}

export const updateTask = (taskId, patch) => app.db.doc(`tasks/${taskId}`).update(patch);
export const addMessage = (message) => app.db.collection('messages').add(message);
// A cycle's card has an id of its own (the session's), so the app can end it later.
export const startCycleCard = (sessionId, card) => app.db.doc(`messages/c-${sessionId}`).set(card);
export const endCycleCard = (sessionId, fields) => app.db.doc(`messages/c-${sessionId}`).update(fields);
// The cards still marked as running: after the app was closed mid-cycle, they are lies.
export async function runningCycleCards() {
  const snap = await app.db.collection('messages').where('cycleOutcome', '==', 'running').get();
  return snap.docs.map((d) => (d.data() || {}).sessionId).filter(Boolean);
}
export const saveProject = (slug, fields, creating) => (creating ? app.db.doc(`projects/${slug}`).set({ ...fields, nextTaskSeq: 1 }) : app.db.doc(`projects/${slug}`).update(fields));
export const saveAgent = (id, fields, creating) => (creating ? app.db.doc(`agents/${id}`).set(fields) : app.db.doc(`agents/${id}`).update(fields));
export const deleteAgent = (id) => app.db.doc(`agents/${id}`).delete();
// The whole document is written: the page cannot know whether it exists yet.
export const saveSettings = (fields) => app.db.doc('settings/board').set({ ...app.settings, ...fields, updatedAt: new Date().toISOString() });

// Documents by path, read from the store itself and not from the last snapshot: a planner's
// messages are applied one after another, and each must see what the one before wrote.
export async function getDoc(path) {
  const snap = await app.db.doc(path).get();
  return snap.exists ? snap.data() || {} : null;
}
export async function listDocs(collection, field, value) {
  const all = app.db.collection(collection);
  const snap = await (field === undefined ? all : all.where(field, '==', value)).get();
  return snap.docs.map((d) => ({ id: d.id, data: d.data() || {} }));
}
export const setDoc = (path, data) => app.db.doc(path).set(data);
export const updateDoc = (path, patch) => app.db.doc(path).update(patch);
export const removeDoc = (path) => app.db.doc(path).delete();
export const addDoc = (collection, data) => app.db.collection(collection).add(data);
