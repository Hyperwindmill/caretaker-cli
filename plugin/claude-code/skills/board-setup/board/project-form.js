// Projects: the form is static markup filled once when it opens, so a live update never rewrites
// a field the owner is typing in.
import { $, el, state, app } from './state.js';
import { str, extraModels } from './rules.js';
import { saveProject } from './data.js';
import { renderDetail } from './render.js';

const MODE_HELP = {
  '': 'The agent can read and edit files in the directory. A task that needs tests or a build will stop and say so.',
  bypassPermissions: 'The agent runs any command on this computer without asking. Choose it only for a folder and tasks you trust.',
  plan: 'The agent can read and report, but changes nothing.',
};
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
export function openProject(slug) {
  const project = slug ? state.projects.get(slug) || {} : {};
  state.editing = slug;
  $('pfTitle').textContent = slug ? `Project ${slug}` : 'New project';
  $('pSlug').value = slug;
  $('pSlug').disabled = !!slug;
  $('pName').value = str(project.name);
  $('pDir').value = str(project.dir);
  fillModels($('pPlanModel'), str(project.plannerModel), 'Same as the developer');
  fillModels($('pModel'), str(project.model), "Claude Code's default");
  fillModels($('pRevModel'), str(project.reviewerModel), 'Same as the developer');
  $('pPlanning').checked = project.planningEnabled !== false;
  $('pReview').checked = project.reviewEnabled !== false;
  $('pModelHelp').textContent = app.modelsRead ? 'Models read from Claude Code on this computer.' : 'Standard models. The installed app also lists the ones your plan adds.';
  $('pMode').value = Object.hasOwn(MODE_HELP, str(project.permissionMode)) ? str(project.permissionMode) : '';
  $('pModeHelp').textContent = MODE_HELP[$('pMode').value];
  $('pMax').value = Number(project.maxRunSeconds) > 0 ? String(project.maxRunSeconds) : '';
  $('pError').textContent = '';
  renderDetail();
  (slug ? $('pName') : $('pSlug')).focus();
}
$('pMode').addEventListener('change', () => { $('pModeHelp').textContent = MODE_HELP[$('pMode').value]; });
$('newProject').addEventListener('click', () => openProject(''));
$('pCancel').addEventListener('click', () => { state.editing = null; renderDetail(); });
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
  if (!/^(\/|~\/)/.test(dir)) return fail('The directory is an absolute path, starting with / or ~/.');
  if (max && !/^[1-9]\d{0,5}$/.test(max)) return fail('The time budget is a whole number of seconds.');
  if (desktop && desktop.fs && app.canRun && !(await desktop.fs.exists(dir).catch(() => true))) return fail(`There is no folder at ${dir} on this computer.`);
  // Empty values mean "use the default": the page cannot remove a field, so it stores the empty value.
  const fields = { name, dir, model: $('pModel').value, plannerModel: $('pPlanModel').value, reviewerModel: $('pRevModel').value,
    planningEnabled: $('pPlanning').checked, reviewEnabled: $('pReview').checked, permissionMode: $('pMode').value, maxRunSeconds: max ? Number(max) : 0 };
  $('pSave').disabled = true;
  fail('');
  try {
    await saveProject(slug, fields, creating);
    state.editing = null;
    renderDetail();
  } catch (e) {
    fail(e && e.code === 'invalid_argument' ? 'You cannot change this board.' : 'Not saved. Try again.');
  }
  $('pSave').disabled = false;
});
