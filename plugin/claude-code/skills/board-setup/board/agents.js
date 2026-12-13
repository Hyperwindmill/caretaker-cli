// Agents: who runs a role's cycles. An agent is a name, a model and its own instructions; a
// project picks one per role. The form is static markup filled once when it opens.
import { $, el, state, app } from './state.js';
import { str, extraModels, MAX_AGENT_PROMPT } from './rules.js';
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
  if (prompt.length > MAX_AGENT_PROMPT) return fail(`The instructions are at most ${MAX_AGENT_PROMPT} characters.`);
  $('aSave').disabled = true;
  fail('');
  try {
    await saveAgent(id, { name, runner: 'claude', model: $('aModel').value, prompt, updatedAt: new Date().toISOString() }, creating);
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
