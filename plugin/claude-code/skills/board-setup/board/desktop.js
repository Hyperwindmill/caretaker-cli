// The desktop layer: installed as an app, the board asks for its permissions, keeps a tray icon
// and notifies. Everything here is absent in a browser view, where `app.desktop` stays null.
import { $, app } from './state.js';
import { renderDetail } from './render.js';
import { readModels, readCaretaker } from './agents.js';
import { stopCycle, releaseInterrupted } from './cycle.js';
import { renderAuto, setAuto } from './queue.js';
import { startOrchestration } from './orchestration.js';

const until = (promise, ms) => Promise.race([promise, new Promise((ok) => setTimeout(() => ok(null), ms))]);

export function notify(title, body) {
  const desktop = app.desktop;
  if (!desktop) return;
  const fallback = () => desktop.notification.show({ body: `${title}: ${body}`.slice(0, 300) }).catch(() => {});
  try { desktop.childProcess.spawn('notify-send', ['-a', 'Caretaker tasks', title, body]).on('error', fallback); } catch { fallback(); }
}

function appIcon(size, dot) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = '#12161c';
  g.beginPath(); g.roundRect(0, 0, size, size, size * 0.22); g.fill();
  const logo = $('logo');
  if (logo.complete && logo.naturalWidth) {
    const w = size * 0.8, h = w * (logo.naturalHeight / logo.naturalWidth);
    g.drawImage(logo, (size - w) / 2, (size - h) / 2, w, h);
  } else {
    g.fillStyle = '#38bdf8'; g.font = `700 ${size * 0.6}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('C', size / 2, size / 2 + size * 0.04);
  }
  if (dot) { g.fillStyle = '#22c55e'; g.beginPath(); g.arc(size * 0.78, size * 0.22, size * 0.18, 0, 7); g.fill(); }
  return c.toDataURL('image/png');
}
let traySig = null; // null until the first set: an empty signature is a real state (no cycle)
export async function setTray() {
  const desktop = app.desktop;
  if (!desktop || !desktop.tray) return;
  const cycles = [...app.cycles.values()];
  const autoRun = app.autoRun;
  const sig = `${cycles.map((c) => `${c.taskId}|${c.role}`).join(',')}|${autoRun}`;
  if (sig === traySig) return;
  const menu = [
    { label: 'Open Caretaker tasks', click: () => desktop.window.show().catch(() => {}) },
    { type: 'separator' },
    ...(cycles.length ? cycles.map((c) => ({ label: `${c.role} running on ${c.taskId}`, submenu: [{ label: 'Stop cycle', click: () => stopCycle(c.taskId, 'stopped') }] })) : [{ label: 'No cycle running', enabled: false }]),
    { label: 'Run tasks automatically', type: 'checkbox', checked: autoRun, click: () => setAuto(!app.autoRun) },
  ];
  try {
    await desktop.tray.set({ icon: appIcon(64, cycles.length > 0), iconIsTemplate: false, toolTip: cycles.length > 1 ? `${cycles.length} cycles running` : cycles.length ? `Cycle running on ${cycles[0].taskId}` : 'Caretaker tasks', menu });
    traySig = sig;
  } catch (e) {
    // No tray here: the window stays the only way in. Say why, once, where the owner can see it.
    if (traySig === null) appBar(`No tray icon: ${String((e && e.message) || e).slice(0, 120)}`);
  }
}

function appBar(text, label, onClick) {
  $('appBar').hidden = !text;
  $('appText').textContent = text || '';
  $('appBtn').hidden = !label;
  $('appBtn').textContent = label || '';
  $('appBtn').onclick = onClick || null;
}
async function enableApp() {
  const desktop = app.desktop;
  const perms = await desktop.permissions.state().catch(() => ({}));
  const access = perms['full-access'];
  if (access === 'granted') {
    app.canRun = true;
    appBar('');
    renderAuto();
    readModels();
    readCaretaker();
    renderDetail();
    setTray();
    releaseInterrupted();
    startOrchestration();
    return;
  }
  if (access === 'prompt') {
    appBar('To run cycles, this app starts Claude Code in your project folders and shows a tray icon.', 'Allow', async () => {
      await desktop.permissions.request().catch(() => {});
      enableApp();
    });
  } else if (access === 'denied') {
    appBar('Running cycles is turned off for this app.', 'Permissions…', async () => {
      await desktop.permissions.manage().catch(() => {});
      enableApp();
    });
  } else {
    appBar('Cycles cannot run in this window. The board still works.');
  }
}
export async function startDesktop() {
  const desktop = await until(window.claude ? window.claude.use('desktop') : null, 70000);
  if (!desktop) return;
  if (!desktop.fs) {
    const install = desktop.install;
    const st = install ? await install.state().catch(() => 'unavailable') : 'unavailable';
    const open = st === 'installed' && install.open;
    if (open || st === 'available') {
      appBar(open ? 'Cycles run from the installed app.' : 'Install this board as an app to run cycles from it.', open ? 'Open app' : 'Install as app',
        () => install[open ? 'open' : 'request']().catch(() => {}));
    }
    return;
  }
  app.desktop = desktop;
  // An older desktop app may not know the call: then it is not Windows, which came with it.
  app.platform = await Promise.resolve().then(() => desktop.os.platform()).catch(() => 'linux');
  const setIcon = () => desktop.app.dock.setIcon(appIcon(256, false)).catch(() => {});
  if ($('logo').complete) setIcon(); else $('logo').addEventListener('load', setIcon);
  // Always the same options: different ones rebuild the window and reload the page.
  desktop.window.setOptions({ width: 1180, height: 780, minWidth: 720, minHeight: 480 }).catch(() => {});
  enableApp();
}
