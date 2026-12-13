// Agents: who runs a role's cycles. An agent is a name, a model and its own instructions; a
// project picks one per role. The form is static markup filled once when it opens.
import { $, el, state, app } from './state.js';
import { str, extraModels, caretakerAgents, isCaretaker, MAX_AGENT_PROMPT } from './rules.js';
import { saveAgent, deleteAgent } from './data.js';
import { renderRail, renderDetail } from './render.js';

function fillModels(select, current, emptyLabel) {
  const known = current === '' || app.models.some(([value]) => value === current);
  const list = [['', emptyLabel], ...app.models, ...(known ? [] : [[current, current]])];
  select.replaceChildren(...list.map(([value, label]) => {
    const option = el('option', '', label === value || !value ? label : `${label} (${value})`);
    option.value = value;
    return option;
  }));
  select.value = current;
}
// Called once the installed app may read files.
export async function readModels() {
  try {
    // ponytail: an undocumented cache of Claude Code; if it moves, the list is just the three aliases.
    const config = JSON.parse(await app.desktop.fs.readFile('~/.claude.json', 'utf8'));
    app.models = [...app.models, ...extraModels(config, app.models)];
    app.modelsRead = true;
  } catch { /* the aliases stay */ }
}

// Whether Caretaker is installed here, and its agents. Called once the installed app may read
// files and start processes. The binary is only looked up, never run: starting it has side effects.
// ponytail: the default home only; CARETAKER_HOME when someone runs the board against another one.
export async function readCaretaker() {
  try {
    const found = await new Promise((ok) => {
      const proc = app.desktop.childProcess.spawn('bash', ['-lc', 'command -v caretaker-cli']);
      proc.on('error', () => ok(false));
      proc.on('exit', (code) => ok(code === 0));
      setTimeout(() => ok(false), 10000);
    });
    if (!found) return;
    app.caretaker = { agents: caretakerAgents(JSON.parse(await app.desktop.fs.readFile('~/.caretaker/agents.json', 'utf8'))) };
  } catch { /* no Caretaker here: agents run on Claude Code */ }
}
function fillCaretaker(select, current) {
  const names = app.caretaker ? app.caretaker.agents : [];
  const known = !current || names.some((a) => a.name === current);
  const list = [['', 'Choose an agent'], ...names.map((a) => [a.name, a.model ? `${a.name} (${a.model})` : a.name]), ...(known ? [] : [[current, current]])];
  select.replaceChildren(...list.map(([value, label]) => {
    const option = el('option', '', label);
    option.value = value;
    return option;
  }));
  select.value = current;
}
function showRunner() {
  const relay = $('aRunner').value === 'caretaker';
  $('aModelRow').hidden = relay;
  $('aCtRow').hidden = !relay;
}
$('aRunner').addEventListener('change', showRunner);

function show() { renderRail(); renderDetail(); }
function confirmDelete(on) {
  $('aDelete').dataset.sure = on ? '1' : '';
  $('aDelete').textContent = on ? 'Really delete?' : 'Delete';
}
export function openAgent(id) {
  const agent = id ? state.agents.get(id) || {} : {};
  state.agentEditing = id;
  $('afTitle').textContent = id ? `Agent ${str(agent.name) || id}` : 'New agent';
  $('aName').value = str(agent.name);
  fillModels($('aModel'), str(agent.model), "Claude Code's default");
  $('aModelHelp').textContent = app.modelsRead ? 'Models read from Claude Code on this computer.' : 'Standard models. The installed app also lists the ones your plan adds.';
  // The choice appears only where Caretaker is installed, or on an agent that already uses it.
  $('aRunnerRow').hidden = !app.caretaker && !isCaretaker(agent);
  $('aRunner').value = isCaretaker(agent) ? 'caretaker' : 'claude';
  $('aRunnerHelp').textContent = app.caretaker ? 'Caretaker is installed on this computer.' : 'Caretaker was not found on this computer: cycles of this agent will fail here.';
  fillCaretaker($('aCtAgent'), str(agent.caretakerAgent));
  showRunner();
  $('aPrompt').value = str(agent.prompt);
  $('aError').textContent = '';
  $('aDelete').hidden = !id;
  confirmDelete(false);
  show();
  $('aName').focus();
}
$('newAgent').addEventListener('click', () => openAgent(''));
$('aCancel').addEventListener('click', () => { state.agentEditing = null; show(); });
$('agentForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (!app.db) return;
  const creating = state.agentEditing === '';
  // ponytail: a time-and-random id; nothing depends on its shape.
  const id = creating ? `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` : state.agentEditing;
  const name = $('aName').value.trim();
  const prompt = $('aPrompt').value.trim();
  const fail = (text) => { $('aError').textContent = text; };
  if (!name) return fail('Give the agent a name.');
  if (name.length > 60) return fail('The name is at most 60 characters.');
  const runner = $('aRunner').value === 'caretaker' ? 'caretaker' : 'claude';
  if (runner === 'caretaker' && !$('aCtAgent').value) return fail('Choose the Caretaker agent.');
  if (prompt.length > MAX_AGENT_PROMPT) return fail(`The instructions are at most ${MAX_AGENT_PROMPT} characters.`);
  $('aSave').disabled = true;
  fail('');
  try {
    await saveAgent(id, { name, runner, model: $('aModel').value, caretakerAgent: $('aCtAgent').value, prompt, updatedAt: new Date().toISOString() }, creating);
    state.agentEditing = null;
    show();
  } catch (e) {
    fail(e && e.code === 'invalid_argument' ? 'You cannot change this board.' : 'Not saved. Try again.');
  }
  $('aSave').disabled = false;
});
// Two presses: the page cannot ask with a dialog. A project that named the agent falls back to
// its developer agent, or to none.
$('aDelete').addEventListener('click', async () => {
  if (!app.db || !state.agentEditing) return;
  if (!$('aDelete').dataset.sure) return confirmDelete(true);
  try {
    await deleteAgent(state.agentEditing);
    state.agentEditing = null;
    show();
  } catch (e) {
    $('aError').textContent = e && e.code === 'invalid_argument' ? 'You cannot change this board.' : 'Not deleted. Try again.';
    confirmDelete(false);
  }
});
