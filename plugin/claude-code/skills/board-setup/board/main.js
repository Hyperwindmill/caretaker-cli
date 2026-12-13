// Start-up: the desktop layer and the database each come up on their own, and every change in
// the store is redrawn and offered to the queue here.
import { $, app } from './state.js';
import { connect } from './data.js';
import { renderRail, renderDetail, keepSelection, setNet, startNav } from './render.js';
import { VERSION } from './version.js';
import { releaseInterrupted } from './cycle.js';
import { pump, renderAuto, settlePending } from './queue.js';
import { startDesktop, setTray } from './desktop.js';
import './orchestration.js';

startNav();
startDesktop();
connect({
  net: setNet,
  projects: renderRail,
  agents: renderRail,
  tasks(live) {
    settlePending();
    if (live) { app.confirmed = true; releaseInterrupted(); }
    renderRail();
    renderDetail();
    keepSelection();
    pump();
  },
  settings() {
    renderAuto();
    setTray();
    pump();
  },
});

// Caretaker's version, which the plugin follows: bottom left, as in Caretaker.
$('version').textContent = `v${VERSION}`;
