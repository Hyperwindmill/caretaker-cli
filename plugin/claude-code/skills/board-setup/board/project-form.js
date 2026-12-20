// Projects: the form is static markup filled once when it opens, so a live update never rewrites
// a field the owner is typing in.
import { $, el, state, app } from './state.js';
import { str, commandList, dockerImage, isClaudeProject, CLAUDE_PROJECT } from './rules.js';
import { saveProject } from './data.js';
import { renderRail, renderDetail } from './render.js';

const MODE_HELP = {
  '': 'The agent can read and edit files in the directory. A task that needs tests or a build will stop and say so.',
  auto: "The agent edits files and runs commands; Claude Code's own check looks at each action first and refuses the risky ones, which the cycle's card then counts as denied. Needs a Claude Code where auto mode is available.",
  bypassPermissions: 'The agent runs any command on this computer without asking. Choose it only for a folder and tasks you trust.',
  plan: 'The agent can read and report, but changes nothing.',
};
// One agent per role; the empty choice falls back (see roleAgent in rules.js). An id whose agent
// was deleted shows as the empty choice.
function fillAgents(select, current, emptyLabel) {
  const list = [['', emptyLabel], ...[...state.agents].map(([id, agent]) => [id, str(agent.name) || id]).sort((x, y) => x[1].localeCompare(y[1]))];
  select.replaceChildren(...list.map(([value, label]) => {
    const option = el('option', '', label);
    option.value = value;
    return option;
  }));
  select.value = state.agents.has(current) ? current : '';
}
export function openProject(slug) {
  const project = slug ? state.projects.get(slug) || {} : {};
  state.editing = slug;
  $('pfTitle').textContent = slug ? `Project ${slug}` : 'New project';
  $('pSlug').value = slug;
  $('pSlug').disabled = !!slug;
  $('pName').value = str(project.name);
  $('pDir').value = str(project.dir);
  $('pClaude').checked = isClaudeProject(project);
  fillAgents($('pPlanAgent'), str(project.plannerAgentId), 'Same as the developer');
  fillAgents($('pAgent'), str(project.agentId), 'No agent');
  fillAgents($('pRevAgent'), str(project.reviewerAgentId), 'Same as the developer');
  $('pPlanning').checked = project.planningEnabled !== false;
  $('pReview').checked = project.reviewEnabled !== false;
  $('pSdd').checked = project.sddEnabled === true;
  const legacy = [str(project.model), str(project.plannerModel), str(project.reviewerModel)].filter(Boolean);
  $('pAgentHelp').textContent = !state.agents.size ? 'No agents yet: add them in Agents. Without one, a cycle runs on Claude Code\'s default model with no instructions of its own.'
    : legacy.length ? `A role without an agent keeps the model saved on this project earlier (${[...new Set(legacy)].join(', ')}).` : 'A role without an agent runs on Claude Code\'s default model.';
  $('pMode').value = Object.hasOwn(MODE_HELP, str(project.permissionMode)) ? str(project.permissionMode) : '';
  $('pModeHelp').textContent = MODE_HELP[$('pMode').value];
  $('pPush').checked = project.pushEnabled === true;
  $('pBoot').value = commandList(project.bootstrapCommands).join('\n');
  $('pTear').value = commandList(project.teardownCommands).join('\n');
  $('pDocker').value = str(project.dockerImage);
  $('pMax').value = Number(project.maxRunSeconds) > 0 ? String(project.maxRunSeconds) : '';
  $('pError').textContent = '';
  renderRail();
  renderDetail();
  (slug ? $('pName') : $('pSlug')).focus();
}
$('pMode').addEventListener('change', () => { $('pModeHelp').textContent = MODE_HELP[$('pMode').value]; });
$('newProject').addEventListener('click', () => openProject(''));
$('pCancel').addEventListener('click', () => { state.editing = null; renderRail(); renderDetail(); });
$('projectForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (!app.db) return;
  const desktop = app.desktop;
  const creating = state.editing === '';
  const slug = creating ? $('pSlug').value.trim() : state.editing;
  const name = $('pName').value.trim();
  const dir = $('pDir').value.trim().replace(/(.)\/+$/, '$1');
  const max = $('pMax').value.trim();
  const fail = (text) => { $('pError').textContent = text; };
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(slug)) return fail('The id is 1 to 40 lowercase letters, digits or hyphens, starting with a letter or digit.');
  if (creating && state.projects.has(slug)) return fail(`A project with the id ${slug} already exists.`);
  if (!name) return fail('Give the project a name.');
  const claude = $('pClaude').checked;
  if ((dir || !claude) && !/^(\/|~\/|[A-Za-z]:[\\/])/.test(dir)) return fail('The directory is an absolute path: it starts with /, ~/ or a drive letter.');
  const image = $('pDocker').value.trim();
  if (image && !dockerImage({ dockerImage: image })) return fail('The Docker image is an image name, like node:22-slim, or the path of a Dockerfile, like ./Dockerfile.');
  if (max && !/^[1-9]\d{0,5}$/.test(max)) return fail('The time budget is a whole number of seconds.');
  if (!claude && desktop && desktop.fs && app.canRun && !(await desktop.fs.exists(dir).catch(() => true))) return fail(`There is no folder at ${dir} on this computer.`);
  // Empty values mean "use the default": the page cannot remove a field, so it stores the empty value.
  const fields = { name, dir, executor: claude ? CLAUDE_PROJECT : '', agentId: $('pAgent').value, plannerAgentId: $('pPlanAgent').value, reviewerAgentId: $('pRevAgent').value,
    planningEnabled: $('pPlanning').checked, reviewEnabled: $('pReview').checked, sddEnabled: $('pSdd').checked, permissionMode: $('pMode').value, maxRunSeconds: max ? Number(max) : 0,
    pushEnabled: $('pPush').checked, bootstrapCommands: commandList($('pBoot').value), teardownCommands: commandList($('pTear').value), dockerImage: $('pDocker').value.trim() };
  $('pSave').disabled = true;
  fail('');
  try {
    await saveProject(slug, fields, creating);
    state.editing = null;
    renderRail();
    renderDetail();
  } catch (e) {
    fail(e && e.code === 'invalid_argument' ? 'You cannot change this board.' : 'Not saved. Try again.');
  }
  $('pSave').disabled = false;
});
