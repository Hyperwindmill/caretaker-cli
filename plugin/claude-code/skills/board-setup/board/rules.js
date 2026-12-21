// The board's rules: who works on a task, what a cycle is told, what it leaves behind, which task
// goes next. Pure: no DOM, no database, no desktop API, so Node runs them in the tests
// (plugin/claude-code/test/). Everything that reaches these functions from the store is untrusted.
// The task phase rules shared with Caretaker and with orchestrators come from phases.js, a byte
// for byte copy of @hyperwindmill/caretaker-protocol's (scripts/sync-plugin-protocol.mjs).
import { CHECKLIST_STATUSES, ROLES, MAX_REVIEW_ROUNDS, activationPhase, completionPhase, reviewTransition } from './phases.js';
export { ROLES, MAX_REVIEW_ROUNDS };

export const str = (v) => (typeof v === 'string' ? v : '');
export const clock = (ms) => `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
export const byCreated = (a, b) => str(a.createdAt).localeCompare(str(b.createdAt));

export function progress(task) {
  const items = Array.isArray(task.checklist) ? task.checklist : [];
  const open = items.filter((i) => i && i.status !== 'skipped');
  return open.length ? `${open.filter((i) => i.status === 'done').length}/${open.length} done` : '';
}

export const STATUSES = CHECKLIST_STATUSES;
export const MODES = ['default', 'acceptEdits', 'auto', 'bypassPermissions', 'dontAsk', 'plan'];
// The modes in which a developer with no window to ask in can still run commands.
const SHELL_MODES = ['auto', 'bypassPermissions'];
export const DEFAULT_RUN_SECONDS = 900;
export const MAX_CHAIN = 12; // ponytail: a plain cap on cycles per Run; a no-progress check when tasks get long
export const SCHEMAS = {
  planner: {
    type: 'object',
    required: ['plan'],
    properties: {
      plan: { type: 'string' },
      blockedReason: { type: 'string' },
      checklist: { type: 'array', items: { type: 'object', required: ['text'], properties: { id: { type: 'string' }, text: { type: 'string' } } } },
    },
  },
  developer: {
    type: 'object',
    required: ['handoff', 'status'],
    properties: {
      handoff: { type: 'string' },
      status: { type: 'string', enum: ['active', 'done', 'blocked'] },
      blockedReason: { type: 'string' },
      checklist: { type: 'array', items: { type: 'object', required: ['id', 'status'], properties: { id: { type: 'string' }, status: { type: 'string', enum: STATUSES } } } },
    },
  },
  reviewer: { type: 'object', required: ['verdict', 'review'], properties: { verdict: { type: 'string', enum: ['PASS', 'CHANGES_REQUESTED'] }, review: { type: 'string' } } },
};
// Planner and reviewer cannot change anything: an explicit allowlist, everything else refused.
export const READ_TOOLS = ['Read', 'Glob', 'Grep'];
export const GIT_READ_TOOLS = ['Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git show:*)'];

// ---------- models
// The models a cycle can be given. The aliases always exist; the installed app adds the ones this
// person's plan offers, read from Claude Code's own config.
export const MODEL_OK = /^[\w.\-\[\]]{1,80}$/;
export const BASE_MODELS = [['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']];
// The [value, label] pairs of Claude Code's parsed ~/.claude.json that `models` does not list yet.
export function extraModels(config, models) {
  return (Array.isArray(config.additionalModelOptionsCache) ? config.additionalModelOptionsCache : [])
    .filter((m) => m && MODEL_OK.test(str(m.value)) && !models.some(([value]) => value === m.value))
    .map((m) => [m.value, str(m.label).slice(0, 40) || m.value]);
}

// ---------- agents
// Who runs a role's cycles: the project's agent for that role, else its developer agent, else none
// (a deleted agent falls through). `agents` maps an agent id to its document.
export function roleAgent(role, project, agents) {
  const ids = role === 'developer' ? [project.agentId] : [project[`${role}AgentId`], project.agentId];
  for (const id of ids) if (str(id) && agents.has(id)) return agents.get(id);
  return null;
}
export const MAX_AGENT_PROMPT = 20000;
// An agent runs on Claude Code, or relays to an agent of an installed Caretaker.
export const isCaretaker = (agent) => !!agent && agent.runner === 'caretaker';
// The agents of a parsed Caretaker agents.json, as { name, model }.
export function caretakerAgents(list) {
  return (Array.isArray(list) ? list : [])
    .filter((a) => a && str(a.name).trim())
    .map((a) => ({ name: a.name, model: str(a.model) }));
}

// ---------- activation
// As in Caretaker: a task with planning on and no plan yet starts in planning, not in active.
export function activationStatus(project, messages) {
  return activationPhase(project.planningEnabled !== false, messages.some((m) => m.type === 'plan'));
}
export const reviewRound = (messages) => messages.filter((m) => m.type === 'review').length + 1;

// ---------- what a cycle is told
const ROLE_BRIEF = {
  planner: (round, noShell, task, image, sdd) => [
    sdd ? 'You are the planner. You can read and search files, and write or edit Markdown files (`.md`): specs and design notes, where this project keeps them. You cannot change any other file or run commands.'
      : 'You are the planner. You can read and search files; you cannot change anything or run commands.',
    'Explore the directory and write the plan the developer will follow: the steps in order, the files each one touches, and how each will be verified.',
    ...(image ? [`The developer's shell commands will run inside a Docker container made from ${isDockerfile(image) ? 'the Dockerfile' : 'the image'} \`${image}\`, with this directory mounted at the same path. Plan only commands that image can run; \`git\` may not be installed there, and the app commits the work itself.`] : []),
    '## Your answer',
    'plan: the plan, in Markdown, for a developer with no memory of this cycle.',
    "checklist: the task's whole checklist as the plan leaves it, in order: one verifiable item per step the developer will tick off. Keep the id of an item that is already there (you may reword it); an item with no id is new; an item you leave out is removed. Leave checklist out to keep the one above as it is.",
    'If the objective cannot be planned without the owner, leave plan empty and say why in blockedReason.',
  ],
  developer: (round, noShell, task, image) => [
    "You are the developer. Follow the plan if there is one. If the latest review asked for changes, address every point of it.",
    'Do the next stretch of work toward the objective, and verify what you finish.',
    // Seen in a real run: without this, a developer that may not run commands blocks on its first test.
    ...(noShell ? ['In this project you can edit files, but shell commands are refused: do not try them. Verify by reading the code closely, and name in your handoff the exact commands the owner should run. Here that counts as verified: not being able to run a command is not a reason to block.'] : []),
    ...(image ? [`Your shell commands run inside a Docker container made from ${isDockerfile(image) ? 'the Dockerfile' : 'the image'} \`${image}\`, which mounts this directory at the same path: what you run there sees the files you edit here. Only what the image holds is available in the shell; \`git\` may be missing, which is not a reason to block.`] : []),
    ...(str(task.branch) && str(task.worktreePath) ? [`You work in a git worktree on the task's own branch, \`${task.branch}\`. The app commits your work after the cycle: do not commit, push, or switch branch.`] : []),
    '## Your answer',
    'handoff: Markdown for a reader with no memory of this cycle: what you did, what you verified and how, what is left, anything the next cycle must know.',
    'checklist: the items whose status changed, by id ("in_progress", "done" only when verified, "skipped").',
    'status: "done" only when the objective is met and verified; "blocked" with blockedReason when you cannot go on without the owner; otherwise "active".',
  ],
  reviewer: (round, noShell, task) => [
    `You are the reviewer, independent of the developer. This is review round ${round} of ${MAX_REVIEW_ROUNDS}.`,
    'You can read and search files and run git status, git diff, git log and git show. You cannot change anything or run anything else.',
    // The app commits after every cycle: in a worktree the working tree is clean and the work is the branch's diff.
    ...(str(task.branch) && str(task.baseRef) ? [`The task's work is committed on its own branch, \`${task.branch}\`, which started from commit ${task.baseRef}. What you review is \`git diff ${task.baseRef}..HEAD\` (\`git log ${task.baseRef}..HEAD\` lists its commits): the working tree itself is clean.`] : []),
    "Check the work in this directory, uncommitted changes included, against the objective, the plan and the owner's messages. The owner's messages override any general idea of what a review should check.",
    '## Your answer',
    'verdict: "PASS" only when the objective is met; otherwise "CHANGES_REQUESTED".',
    'review: Markdown: what you checked and, when you ask for changes, exactly what must change.',
  ],
};
// `agent` matters only for a Caretaker agent: its instructions and the answer's format have no
// command-line flag there, so they travel in the prompt.
// `project` tells a Claude Code developer whether it may run commands (`auto` and `bypassPermissions` let it).
// SDD mode, as in Caretaker: the planner may also write Markdown files, which the cycle's commit
// puts on the task's branch. Off unless the project turns it on.
export const sddOn = (project) => !!project && project.sddEnabled === true;
export const SDD_TOOLS = ['Write(**/*.md)', 'Edit(**/*.md)', 'MultiEdit(**/*.md)'];
export function cyclePrompt(role, task, messages, round, agent, project) {
  const items = (Array.isArray(task.checklist) ? task.checklist : []).filter(Boolean);
  // In a container only a task in a worktree: a project outside git ignores the image.
  const image = str(task.worktreePath) ? dockerImage(project) : '';
  const notes = messages
    .filter((m) => ['handoff', 'chat', 'plan', 'review'].includes(m.type))
    .map((m) => `### ${m.role === 'user' ? 'Owner' : str(m.agentLabel) || 'Agent'} (${str(m.type)}, ${str(m.createdAt)})\n${str(m.content)}`)
    .join('\n\n');
  return [
    `You are running one cycle on task ${task.id}: ${str(task.title)}.`,
    'You work in the current directory. What follows is everything you know: nothing else carries over from earlier cycles.',
    `## Objective\n${str(task.objective) || '(none written)'}`,
    `## Checklist\n${items.map((i) => `- [${str(i.id)}] (${str(i.status)}) ${str(i.text)}`).join('\n') || '(none)'}`,
    `## Plans, handoff notes, reviews and the owner's messages, oldest first\n${notes || '(none yet)'}`,
    "The owner's messages are instructions.",
    ROLE_BRIEF[role](round, !isCaretaker(agent) && !image && !SHELL_MODES.includes((project || {}).permissionMode), task, image, sddOn(project)).join('\n'),
    ...(isCaretaker(agent) ? [
      // A Caretaker agent may hold Caretaker's own task tools: this task is not in that store.
      'This task is kept by the board that started you, not in your task store: do not look it up, create or update it with task tools. Everything you know about it is above, and your answer below is how you report.',
      ...(str(agent.prompt).trim() ? [`## Your own instructions\n${str(agent.prompt).trim().slice(0, MAX_AGENT_PROMPT)}`] : []),
      `## Format of your answer\nEnd your reply with the answer as one JSON object in a \`\`\`json block, with the fields described above, matching this JSON Schema:\n${JSON.stringify(SCHEMAS[role])}`,
    ] : []),
  ].join('\n\n');
}

// The answer of a Caretaker agent, found in its reply: the last \`\`\`json block, else the last
// JSON object in the text. Null when there is none.
export function parseAnswer(text) {
  text = str(text);
  const object = (source) => { try { const v = JSON.parse(source); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; } };
  const blocks = [...text.matchAll(/```json\s*\n([\s\S]*?)```/g)];
  for (const block of blocks.reverse()) { const v = object(block[1]); if (v) return v; }
  const end = text.lastIndexOf('}');
  // ponytail: tries every "{" before the last "}", fine for a reply; a real scanner if replies get huge.
  for (let start = text.lastIndexOf('{', end); start >= 0; start = text.lastIndexOf('{', start - 1)) {
    const v = object(text.slice(start, end + 1));
    if (v) return v;
    if (start === 0) break;
  }
  return null;
}
// The final blob of `caretaker-cli run --output json`, in the shape of Claude Code's result event.
export const caretakerResult = (blob) => ({ structured_output: parseAnswer(blob.text), result: str(blob.text) });

// ---------- git: a task's own worktree and branch, as in Caretaker
// The app runs the git commands (git.js); what they are called and what follows from them is here.
const titleSlug = (title) => str(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'task';
// A branch the task already has is kept: deriving it again from a changed title would orphan its commits.
export const taskBranch = (task) => str(task.branch) || `caretaker/task-${task.id}-${titleSlug(task.title)}`;
// Not under ~/.claude: Claude Code refuses to edit files there.
// Forward slashes on every system: git and the app's file calls take them on Windows too.
export const worktreePath = (home, taskId) => `${str(home).replace(/[\\/]+$/, '')}/.caretaker-tasks/worktrees/${taskId}`;
// Where the cycle works inside the worktree: the project's own place in its repository.
export const workDir = (worktree, prefix) => { const rel = str(prefix).replace(/^\/+|\/+$/g, ''); return rel ? `${worktree}/${rel}` : worktree; };
// "chore(auto):", as Caretaker: "wip" is not a conventional-commits type.
export const commitMessage = (task) => `chore(auto): ${str(task.title).replace(/\s+/g, ' ').trim() || task.id}`;
// The commands of a project setting: one per line in the form, a list of strings in the store.
export const commandList = (value) => (Array.isArray(value) ? value : str(value).split('\n')).map((c) => str(c).trim()).filter(Boolean);
const OUTPUT_TAIL = 2000;
const exitText = (f) => (f.code === null || f.code === undefined ? 'timed out' : `exit ${f.code}`);
export const bootstrapError = (failure) => `Bootstrap command failed: \`${failure.command}\` (${exitText(failure)})\n${str(failure.output).trim().slice(-OUTPUT_TAIL)}`;
// Teardown never stops the worktree's removal: its failures are one note on the thread.
export const teardownNote = (failures, total) => `Teardown: ${failures.length} of ${total} command(s) failed. The worktree is removed anyway.\n${failures.map((f) => `\n\`${f.command}\` (${exitText(f)})\n\`\`\`\n${str(f.output).trim().slice(-OUTPUT_TAIL)}\n\`\`\``).join('')}`;
// ---------- a task's container
// Docker isolation, as Caretaker reduced: a project with an image gives each task in a worktree a
// container of its own, kept alive as a shell to `docker exec` into. Bootstrap, teardown and the
// agent's shell commands run there; the agent's file tools and the app's git stay on the host.
// An image ref, or (as in Caretaker) a value that starts with `.`, `/` or `\`: the path of a
// Dockerfile, built into an image of the project's own. A leading `-` would be read by docker as
// an option; neither form can start with one.
export const isDockerfile = (image) => /^[./\\]/.test(str(image).trim());
export const dockerImage = (project) => { const image = str(project && project.dockerImage).trim(); return isDockerfile(image) ? (/[\r\n\0]/.test(image) ? '' : image) : /^[a-zA-Z0-9][\w./:@-]*$/.test(image) ? image : ''; };
// The Dockerfile of a project: its file (a relative path is the project directory's), the build
// context (the Dockerfile's own directory) and the tag of the image built from it. null for an
// image ref. The path keeps the separators it was written with.
export function dockerfilePlan(projectId, project) {
  const image = dockerImage(project);
  if (!isDockerfile(image)) return null;
  const sep = /^[A-Za-z]:\\/.test(str(project.dir)) ? '\\' : '/';
  const absolute = /^[/\\]/.test(image);
  const file = absolute ? image : `${str(project.dir).replace(/[\\/]+$/, '')}${sep}${image.replace(/^(\.[\\/])+/, '')}`;
  const cut = Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\'));
  return { file, context: cut > 0 ? file.slice(0, cut) : file.slice(0, cut + 1), tag: `caretaker-tasks-project-${str(projectId).toLowerCase().replace(/[^a-z0-9_.-]/g, '-')}:latest` };
}
export const dockerBuildArgs = (plan) => ['build', '-f', plan.file, '-t', plan.tag, plan.context];
export const containerName = (taskId) => `caretaker-tasks-${str(taskId).replace(/[^a-zA-Z0-9_.-]/g, '-')}`;
// Where a host path sits in the container: the same path, except a Windows drive path, which
// cannot exist in a Linux container (`C:\\wt` is mounted and worked in as `/c/wt`). As Caretaker.
export const containerPath = (hostPath) => {
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(str(hostPath));
  return m ? `/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`.replace(/\/+$/, '') : str(hostPath);
};
// `--entrypoint sleep`: the image's own entrypoint (a service stack, say) never runs. `user`
// ("uid:gid", none on Windows) keeps what the container writes owned by the owner. The git
// directory of the repository is mounted too, so the worktree is a repository inside as well.
export function dockerRunArgs({ name, image, worktree, gitDir, dir, user }) {
  const mounts = [worktree, gitDir].filter(Boolean).flatMap((m) => ['-v', `${m}:${containerPath(m)}`]);
  return ['run', '-d', '--entrypoint', 'sleep', ...(user ? ['--user', user] : []), ...mounts, '-w', containerPath(dir), '--name', name, image, 'infinity'];
}
export const dockerExecArgs = (name, dir, command) => ['exec', '-w', containerPath(dir), name, 'sh', '-lc', command];
// Why a cycle cannot run in this project's container, or ''. Planner and a Claude Code reviewer
// have no shell to contain (read tools, and git reads for the reviewer).
export function dockerBlock(role, agent, project) {
  if (!str(project && project.dockerImage).trim()) return '';
  if (!dockerImage(project)) return `The project's Docker image is neither an image name nor the path of a Dockerfile: ${str(project.dockerImage).trim().slice(0, 120)}`;
  return '';
}
// A Claude Code developer's shell, as Caretaker does it: a PreToolUse hook rewrites every Bash
// command so that it runs in the container. Mechanical, not an instruction the agent could forget.
// The script is node's: argv [container, workdir]; base64 keeps the command out of quoting.
// On Windows the Bash tool is Git Bash, which would turn `/c/...` arguments into `C:/...`.
export const DOCKER_HOOK_PATH = '.claude/caretaker-tasks/docker-hook.mjs'; // under the home directory
export const DOCKER_HOOK_SCRIPT = `let raw = '';
process.stdin.on('data', (c) => { raw += c; });
process.stdin.on('end', () => {
  const [container, workdir] = process.argv.slice(2);
  const cmd = JSON.parse(raw).tool_input.command;
  if (typeof cmd !== 'string' || !container || !workdir) process.exit(2);
  const b64 = Buffer.from(cmd, 'utf8').toString('base64');
  const pre = process.platform === 'win32' ? 'MSYS_NO_PATHCONV=1 ' : '';
  const wrapped = \`\${pre}docker exec -w "\${workdir}" \${container} sh -lc "echo \${b64} | base64 -d | sh"\`;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { command: wrapped } } }));
});
`;
// `|| exit 2`: a hook that cannot run (no node, a broken script) refuses the command. Without it
// Claude Code would go on and run the command on this computer. Double quotes hold in sh and cmd.
export const dockerHookSettings = (hookPath, container, dir) => ({
  hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `node "${hookPath}" ${container} "${containerPath(dir)}" || exit 2` }] }] },
});
// What the developer may use in place of the project's permission mode: any shell command (the
// hook contains it) and the file tools inside its directory only. `//path` is Claude Code's
// absolute path; a Windows path is matched in the same `/c/...` form containerPath gives.
export const dockerAllowlist = (dir) => { const scope = `/${containerPath(dir)}/**`; return ['Bash', 'Glob', 'Grep', `Read(${scope})`, `Edit(${scope})`, `Write(${scope})`, `MultiEdit(${scope})`]; };
export const teardownSkipped = (name, why) => `Teardown skipped: the task's container \`${name}\` could not be started (${str(why).slice(0, 300)}), and the project's teardown commands are not run on this computer instead. The worktree is removed anyway.`;

// What the git step after a cycle changes in the cycle's end. `git`: { commitError, pushed (tried),
// pushError }. A commit that failed blocks the task: its work is not on the branch. A push that
// failed blocks only a task about to be done (the gate); earlier it is a note, and the next cycle
// tries again. `finalize`: the task is done and its work is safe, so the worktree goes.
export function gitEnd(end, git) {
  const notes = [];
  let patch = end.patch;
  const block = (reason) => { patch = { ...patch, status: 'blocked', blockedReason: reason.slice(0, 600) }; };
  const finishing = !!end.after && end.after.status === 'done';
  if (git.commitError) block(`The cycle's work could not be committed: ${git.commitError}`);
  else if (git.pushError && finishing) block(`The task's branch could not be pushed, so the task is not done: ${git.pushError}`);
  else if (git.pushError) notes.push(`The task's branch could not be pushed (the next cycle tries again): ${str(git.pushError).slice(0, 600)}`);
  const blocked = patch !== end.patch;
  const after = end.after ? { ...end.after, ...patch } : null;
  return { ...end, patch, after, goOn: end.goOn && !blocked, broken: end.broken || blocked, notes, finalize: finishing && !blocked };
}

// ---------- a cycle's transcript
// The app keeps what a cycle said and did, as it hears it from the process: the events below,
// one JSON object per line in a file of its own, and in memory while the cycle runs.
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const MAX_RESULT = 8000; // characters kept of one tool result, and of one tool input
const clip = (text) => (text.length > MAX_RESULT ? `${text.slice(0, MAX_RESULT)}\n[… ${text.length - MAX_RESULT} more characters]` : text);
const plain = (content) => (typeof content === 'string' ? content : (Array.isArray(content) ? content : []).map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n'));
export const transcriptPath = (sessionId) => `~/.claude/caretaker-tasks/cycles/${sessionId}.jsonl`;
// What is kept of one event of the process's output, or null. `relay`: a Caretaker agent, which
// prints one final blob. The answer itself (StructuredOutput) is left out: it is the thread's note.
export function slimEvent(event, relay) {
  if (!event || typeof event !== 'object') return null;
  if (relay) return typeof event.text === 'string' ? { type: 'assistant', blocks: [{ t: 'text', text: event.text }] } : null;
  const content = (event.message && Array.isArray(event.message.content) ? event.message.content : []).filter(Boolean);
  if (event.type === 'assistant') {
    const blocks = content.flatMap((b) => {
      if (b.type === 'text' && str(b.text).trim()) return [{ t: 'text', text: b.text }];
      if (b.type === 'tool_use' && b.name !== 'StructuredOutput') return [{ t: 'tool', id: str(b.id), name: str(b.name), input: clip(JSON.stringify(b.input === undefined ? {} : b.input, null, 2)) }];
      return [];
    });
    return blocks.length ? { type: 'assistant', blocks } : null;
  }
  if (event.type === 'user') {
    const results = content.filter((b) => b.type === 'tool_result').map((b) => ({ id: str(b.tool_use_id), text: clip(plain(b.content)), error: b.is_error === true }));
    return results.length ? { type: 'results', results } : null;
  }
  if (event.type === 'result' && event.is_error === true) return { type: 'notice', text: clip(str(event.result) || 'The run ended with an error.') };
  return null;
}
// The kept events as what the cycle view draws: the prompt, the agent's text, and its tool calls
// each with its result (a result with no call it belongs to is dropped).
export function transcriptItems(events) {
  const items = [];
  const tools = new Map();
  for (const e of Array.isArray(events) ? events : []) {
    if (!e) continue;
    if (e.type === 'prompt') items.push({ kind: 'prompt', text: str(e.text) });
    if (e.type === 'notice') items.push({ kind: 'notice', text: str(e.text) });
    for (const b of e.type === 'assistant' && Array.isArray(e.blocks) ? e.blocks : []) {
      if (b && b.t === 'text') items.push({ kind: 'text', text: str(b.text) });
      if (b && b.t === 'tool') { const item = { kind: 'tool', name: str(b.name), input: str(b.input), result: '', error: false, done: false }; tools.set(b.id, item); items.push(item); }
    }
    for (const r of e.type === 'results' && Array.isArray(e.results) ? e.results : []) {
      const item = r && tools.get(r.id);
      if (item) { item.result = str(r.text); item.error = r.error === true; item.done = true; }
    }
  }
  return items;
}
export const parseTranscript = (text) => str(text).split('\n').flatMap((line) => { try { const v = JSON.parse(line); return v && typeof v === 'object' ? [v] : []; } catch { return []; } });
// One line for a tool call: its name and the argument that says most.
export function toolSummary(item) {
  let input = {};
  try { input = JSON.parse(item.input) || {}; } catch { /* clipped or not an object */ }
  const key = ['file_path', 'path', 'pattern', 'command', 'query', 'url', 'description'].find((k) => typeof input[k] === 'string');
  return key ? `${item.name} ${input[key].replace(/\s+/g, ' ').slice(0, 120)}` : item.name;
}
// How a cycle ended, in Caretaker's own words for it.
export const OUTCOME_LABELS = { running: 'running', plan: 'plan', handoff: 'handoff', completed: 'completed', blocked: 'blocked', 'review-pass': 'review passed', 'review-changes': 'changes requested', aborted: 'stopped', failed: 'failed' };
function outcomeName(done, outcome, error) {
  if (done.why) return 'aborted';
  if (error || !outcome) return 'failed';
  if (outcome.type === 'plan') return 'plan';
  if (outcome.type === 'review') return /^\*\*Review passed/.test(outcome.content) ? 'review-pass' : 'review-changes';
  if (outcome.status === 'blocked') return 'blocked';
  return outcome.status === 'done' || outcome.status === 'reviewing' ? 'completed' : 'handoff';
}

// ---------- how a cycle is launched
// The program and the arguments of one cycle, started in the project's directory (see startPlan
// for how each system starts them: nothing here is a shell line, so nothing is quoted).
// `agent` is the role's agent (see roleAgent) or null: it brings the model and its own
// instructions. Without one, the models an older board saved on the project still apply.
// A Caretaker agent runs through `caretaker-cli run`: the planner read-only, the others with the
// tools its own configuration gives it (the project's permission mode is a Claude Code setting).
// `sessionId` (a UUID the app chooses) makes a Claude Code cycle a session that `claude --resume`
// can continue; without one the cycle leaves no session behind.
// `docker` ({ name, dir, hook }): the task's running container, the cycle's directory and the hook
// script's path. A Caretaker agent that can write runs its shell there; a Claude Code developer
// gets the Bash-rewrite hook and, in place of the project's permission mode, `dontAsk` with its
// file tools held to the directory.
export function cycleCommand(role, project, agent, sessionId, docker) {
  const container = str(docker && docker.name);
  if (isCaretaker(agent)) return { cmd: 'caretaker-cli', args: ['run', '-', '--agent', str(agent.caretakerAgent), '--output', 'json', '--dir', '.', ...(role === 'planner' ? ['--read-only', ...(sddOn(project) ? ['--sdd'] : [])] : ['--unattended']), ...(container && role !== 'planner' ? ['--docker-container', container] : [])] };
  const legacy = role === 'developer' ? str(project.model) : str(project[`${role}Model`]) || str(project.model);
  const picked = agent ? str(agent.model) : legacy;
  const model = MODEL_OK.test(picked) ? ['--model', picked] : [];
  const brief = agent ? str(agent.prompt).trim().slice(0, MAX_AGENT_PROMPT) : '';
  const extra = brief ? ['--append-system-prompt', brief] : [];
  const mode = MODES.includes(project.permissionMode) ? project.permissionMode : 'acceptEdits';
  const tools = role === 'reviewer' ? [...READ_TOOLS, ...GIT_READ_TOOLS] : sddOn(project) ? [...READ_TOOLS, ...SDD_TOOLS] : READ_TOOLS;
  const access = role !== 'developer' ? ['--permission-mode', 'dontAsk', '--allowedTools', ...tools]
    : container ? ['--permission-mode', 'dontAsk', '--allowedTools', ...dockerAllowlist(docker.dir), '--settings', JSON.stringify(dockerHookSettings(docker.hook, container, docker.dir))]
      : ['--permission-mode', mode];
  const session = UUID.test(str(sessionId)) ? ['--session-id', sessionId] : ['--no-session-persistence'];
  return { cmd: 'claude', args: ['-p', '--output-format', 'stream-json', '--verbose', ...session, ...access, ...model, ...extra, '--json-schema', JSON.stringify(SCHEMAS[role])] };
}

// ---------- the system the app runs on
// Everything the app starts is a program with its arguments; these say how each system starts
// one. `platform` is the desktop API's os.platform(): 'win32', 'darwin', 'linux'.
export const isWin = (platform) => platform === 'win32';
// One argument inside a cmd.exe line that starts a .cmd script (cross-spawn's rules: quotes
// and backslashes for the program, then every cmd metacharacter escaped twice, since the script
// hands its arguments to cmd again). cmd.exe cannot carry a line break: it becomes a space.
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;
export function winArg(arg) {
  const quoted = `"${String(arg).replace(/[\r\n]+/g, ' ').replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`;
  return quoted.replace(CMD_META, '^$1').replace(CMD_META, '^$1');
}
// The file `where <program>` found that Windows can start: an .exe before a .cmd or .bat script
// (an npm install leaves a script). '' when there is none.
export function pickProgram(whereOutput) {
  const files = str(whereOutput).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return files.find((f) => /\.exe$/i.test(f)) || files.find((f) => /\.(cmd|bat)$/i.test(f)) || '';
}
// What to hand to the desktop API's spawn. Elsewhere than Windows the program starts from a login
// shell, for the PATH of the owner's version managers, and gets its arguments as they are
// ("$@"). On Windows an .exe starts directly and a script through cmd.exe; `found` is
// pickProgram's answer for the program. The script's path is only quoted, not escaped like its
// arguments: cmd.exe reads the program name once, and a caret-escaped name is not found, so
// every cycle failed at once (reported on Windows with claude.cmd).
export function startPlan(platform, cmd, args, found = '') {
  if (!isWin(platform)) return { command: 'bash', args: ['-lc', 'exec "$0" "$@"', cmd, ...args], options: {} };
  if (/\.(cmd|bat)$/i.test(found)) return { command: `"${found}"`, args: args.map(winArg), options: { shell: true } };
  return { command: found || cmd, args, options: {} };
}
export const runSeconds = (project) => (Number(project.maxRunSeconds) > 0 ? Number(project.maxRunSeconds) : DEFAULT_RUN_SECONDS);

// ---------- what a cycle leaves behind
// What a cycle that ended on its own leaves behind: the message for the thread and the task's
// next status. The phase rules, in one place.
export function cycleOutcome(role, out, round, reviewOn, tail) {
  out = out || {};
  const text = (value) => (typeof value === 'string' ? value.trim() : '');
  if (role === 'planner') {
    if (text(out.plan)) return { type: 'plan', content: text(out.plan), status: 'active' };
    if (text(out.blockedReason)) return { type: 'system', content: `The planner could not plan: ${text(out.blockedReason)}`, status: 'blocked', blockedReason: text(out.blockedReason) };
    return { type: 'system', content: `Planning cycle ended without a plan.${tail ? ` Last output: ${tail}` : ''}`, status: 'blocked', blockedReason: 'The planner left no plan.' };
  }
  if (role === 'reviewer') {
    const review = text(out.review) || '(the reviewer wrote nothing)';
    // Fail-safe: anything but an explicit PASS asks for changes.
    const next = reviewTransition(out.verdict === 'PASS' ? 'pass' : 'changes', round);
    if (next === 'done') return { type: 'review', content: `**Review passed** (round ${round})\n\n${review}`, status: 'done' };
    const content = `**Changes requested** (round ${round} of ${MAX_REVIEW_ROUNDS})\n\n${review}`;
    if (next === 'block') return { type: 'review', content, status: 'blocked', blockedReason: `The review asked for changes ${round} times. Unblock to grant one more attempt.` };
    return { type: 'review', content, status: 'active' };
  }
  if (!text(out.handoff)) return { type: 'system', content: `Cycle ended without a handoff note.${tail ? ` Last output: ${tail}` : ''}`, status: 'blocked', blockedReason: 'The developer left no handoff note.' };
  const content = text(out.handoff);
  if (out.status === 'done') return { type: 'handoff', content, status: completionPhase(!!reviewOn) };
  if (out.status === 'blocked') return { type: 'handoff', content, status: 'blocked', blockedReason: text(out.blockedReason) || 'Blocked by the agent without a reason.' };
  return { type: 'handoff', content, status: 'active' };
}

// Everything a finished cycle writes, however it ended (on its own, stopped, timed out, failed).
// `done` is the cycle record ({ taskId, role, agentName, chain, startStatus, round, reviewOn, result, model, why }),
// `task` the task as the board shows it now (may be missing), `error` the launch or exit error,
// `ran` the elapsed time as text. Returns the thread message, the task patch, the task after the
// patch, whether the same Run goes on with another cycle, and whether the cycle broke or failed;
// `card` is how the cycle's own message on the thread ends.
// The checklist a plan leaves, with Caretaker's own semantics: an item with a known id keeps it and
// its status, the others are new and pending, the order is the plan's, what is left out is gone.
// Nothing usable given: the checklist stays as it is.
export function plannedChecklist(current, given) {
  const old = new Map((Array.isArray(current) ? current : []).filter(Boolean).map((i) => [String(i.id), i]));
  const items = (Array.isArray(given) ? given : []).filter((g) => g && str(g.text).trim()).slice(0, 50);
  if (!items.length) return null;
  const used = new Set(items.map((g) => String(g.id)).filter((id) => old.has(id)));
  let n = 0;
  const fresh = () => { do n += 1; while (old.has(`c${n}`) || used.has(`c${n}`)); used.add(`c${n}`); return `c${n}`; };
  const seen = new Set();
  return items.map((g) => {
    const kept = old.has(String(g.id)) && !seen.has(String(g.id)) ? old.get(String(g.id)) : null;
    if (kept) seen.add(String(g.id));
    return { id: kept ? String(kept.id) : fresh(), text: str(g.text).trim().slice(0, 500), status: kept ? kept.status : 'pending' };
  });
}

export function cycleEnd(done, task, error, now, ran) {
  // A process the app killed (Stop, Pause, time budget) exits non-zero: that is not a failure.
  if (done.why) error = '';
  const out = (done.result && done.result.structured_output) || null;
  const broken = done.why || error;
  const outcome = broken ? null : cycleOutcome(done.role, out, done.round, done.reviewOn, str(done.result && done.result.result).slice(-2000));
  let content = outcome ? outcome.content : '';
  if (done.why === 'stopped' || done.why === 'paused') content = `The ${done.role}'s cycle was stopped by the owner after ${ran}.`;
  else if (done.why === 'timeout') content = `The ${done.role}'s cycle was stopped: it ran past its time budget (${ran}).`;
  else if (error) content = `The ${done.role}'s cycle failed: ${error}`.slice(0, 4000);
  const denials = (done.result && Array.isArray(done.result.permission_denials) ? done.result.permission_denials : []).length;
  if (denials && done.role === 'developer') content += `\n\n_${denials} tool call${denials === 1 ? ' was' : 's were'} denied by the project's permission mode._`;
  const patch = { cycleStartedAt: '', updatedAt: now };
  if (task && outcome && done.role === 'developer' && Array.isArray(out && out.checklist)) {
    const changes = new Map(out.checklist.filter((c) => c && STATUSES.includes(c.status)).map((c) => [String(c.id), c.status]));
    patch.checklist = (Array.isArray(task.checklist) ? task.checklist : []).map((i) => (i && changes.has(String(i.id)) ? { ...i, status: changes.get(String(i.id)) } : i));
  }
  // Only with a plan: a planner that blocks changes nothing.
  if (task && outcome && outcome.type === 'plan') {
    const planned = plannedChecklist(task.checklist, out && out.checklist);
    if (planned) patch.checklist = planned;
  }
  // The task on the board is the truth: a status the owner changed while the cycle ran is left alone.
  const untouched = task && task.status === done.startStatus;
  if (outcome && outcome.status && untouched && outcome.status !== task.status) {
    patch.status = outcome.status;
    if (outcome.blockedReason) patch.blockedReason = outcome.blockedReason;
  }
  // A cycle that failed or ran out of time blocks the task: the reason is on the board, and
  // nothing starts it again until the owner unblocks it.
  if (untouched && (error || done.why === 'timeout')) {
    patch.status = 'blocked';
    // The start says what failed and the end says why: a command's error is its last lines.
    const why = `The ${done.role}'s cycle failed: ${error}`;
    patch.blockedReason = error ? (why.length > 500 ? `${why.slice(0, 140)} […] ${why.slice(-340)}` : why) : `The ${done.role}'s cycle ran past the time budget. Raise it in the project form, or unblock to try again.`;
  }
  let after = task ? { ...task, ...patch } : null;
  const goOn = outcome && untouched && after && ROLES[after.status];
  if (goOn && done.chain + 1 >= MAX_CHAIN) {
    patch.status = 'blocked';
    patch.blockedReason = `${MAX_CHAIN} cycles in a row without finishing. Unblock to go on.`;
    after = { ...task, ...patch };
  }
  const type = outcome ? outcome.type : 'system';
  const agentLabel = `${done.agentName || done.role} · ${done.model || 'claude'}`;
  const message = { taskId: done.taskId, type, role: type === 'system' ? 'system' : 'assistant', agentLabel, content: content.slice(0, 100000), createdAt: now };
  // What the cycle's own card on the thread becomes.
  const card = { cycleOutcome: outcomeName(done, outcome, error), agentLabel, endedAt: now, ran, tools: Number(done.tools) || 0 };
  return { message, card, patch, after, goOn: !!(goOn && ROLES[after.status]), broken: !!broken, failed: !!error };
}

// ---------- several cycles at once
// One cycle per task and per directory, up to a limit the owner sets. A cycle holds its project's
// directory while its worktree is made ready, then only the worktree: so tasks of one git project
// run side by side, each in its own worktree, and a project that works in place runs one at a time.
export const DEFAULT_MAX_CYCLES = 2;
export const MAX_CYCLES_CAP = 6;
export const maxCycles = (settings) => { const n = Number((settings || {}).maxCycles); return Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_CYCLES_CAP) : DEFAULT_MAX_CYCLES; };
// The directory a cycle on this task takes when it starts: its worktree once it has one, else the
// project's (where a first cycle makes the worktree, or where a project outside git works).
export const holdDir = (task, project) => str(task.worktreePath) || str((project || {}).dir);
// What the running cycles hold: `cycles` are { taskId, dir }.
export const busyNow = (cycles, max = Infinity) => ({ tasks: new Set(cycles.map((c) => c.taskId)), dirs: new Set(cycles.map((c) => str(c.dir))), full: cycles.length >= max, count: cycles.length });
// ---------- a project worked on by a Claude Project
// A project whose `executor` is "claude-project" belongs to a Claude Project: its coordinator and
// threads write the tasks on this board, and work in clones of their own. The app starts nothing
// for it (no Run, no queue, no chain, no worktree, container or bootstrap) and only shows and edits
// the data. Any other value, or none, is the app's own cycles.
export const CLAUDE_PROJECT = 'claude-project';
export const isClaudeProject = (project) => !!project && project.executor === CLAUDE_PROJECT;
// What the owner copies into the Claude Project for a task: the brief a cycle of its role would
// get. A project thread has a shell and a clone of its own, so the brief says nothing of this
// computer's permission mode, container or worktree.
export function projectBrief(task, messages, project) {
  const role = ROLES[str(task.status)] || 'developer';
  const own = { ...(project || {}), permissionMode: 'bypassPermissions', dockerImage: '' };
  const bare = { ...task, branch: '', worktreePath: '', baseRef: '' };
  return [
    `Brief for task ${task.id} of the board's project ${str(task.projectId)}, for the ${role}. The board runs no cycle for this project: work in your own clone of the repository, on a branch of your own, and report back as below.`,
    cyclePrompt(role, bare, messages, reviewRound(messages), null, own),
  ].join('\n\n');
}

// Why a cycle on this task cannot start now, or ''.
export function runBlock(task, project, busy) {
  if (isClaudeProject(project)) return 'This project is worked on by a Claude Project: the board runs no cycle for it. Copy the brief for the project instead.';
  if (busy.tasks.has(task.id)) return 'A cycle is already running on this task.';
  if (busy.full) return `${busy.count} cycle${busy.count === 1 ? ' is' : 's are'} running, which is the limit set under the task list.`;
  if (busy.dirs.has(holdDir(task, project))) return 'Another cycle is working in this project\'s directory. It can start when that one ends, or, in a git project, once that one has its worktree.';
  return '';
}

// ---------- the queue
// The task the queue takes next. `pending` maps a task id to the patch a cycle just wrote and the
// snapshot does not show yet; `held` are the tasks the queue skips until the owner presses Run.
// `busy` is what the running cycles hold (see busyNow): the queue never takes what Run would refuse.
export function nextTask(tasks, projects, pending, held, busy = busyNow([])) {
  return tasks
    .map((t) => (pending.has(t.id) ? { ...t, ...pending.get(t.id) } : t))
    .filter((t) => ROLES[t.status] && t.archived !== true && !held.has(t.id) && str((projects.get(str(t.projectId)) || {}).dir))
    .filter((t) => !runBlock(t, projects.get(str(t.projectId)), busy))
    // The task untouched for longest goes first, so tasks take turns.
    .sort((a, b) => str(a.updatedAt).localeCompare(str(b.updatedAt)))[0];
}

// ---------- the task form
// A checklist written as text, one item per line (a leading `- `, `* ` or `- [ ] ` is dropped), as
// the owner edits it: a line whose text is an item's keeps that item, with its id and status; any
// other line is a new pending item; an item with no line is removed. Rewording a done item makes
// it a new one, which is the honest reading: what was ticked is not what is written now.
export const checklistText = (checklist) => (Array.isArray(checklist) ? checklist : []).filter(Boolean).map((i) => str(i.text)).join('\n');
export function checklistFromText(text, old) {
  const before = (Array.isArray(old) ? old : []).filter((i) => i && str(i.id));
  const used = new Set();
  let next = Math.max(0, ...before.map((i) => Number((/^c(\d+)$/.exec(str(i.id)) || [])[1]) || 0));
  return str(text).split(/\r?\n/).map((line) => line.trim().replace(/^(?:[-*]\s+)?(?:\[[ xX]\]\s+)?/, '').trim()).filter(Boolean).map((line) => {
    const kept = before.find((i) => !used.has(i.id) && str(i.text).trim() === line);
    if (kept) { used.add(kept.id); return { id: kept.id, text: line, status: str(kept.status) || 'pending' }; }
    next += 1;
    return { id: `c${next}`, text: line, status: 'pending' };
  });
}
// The next task number of a project: its counter, never below a number a task already has (the
// master session and a planner create tasks too).
export const nextSeq = (project, tasks) => Math.max(Number(project && project.nextTaskSeq) || 1, ...tasks.map((t) => (Number(t.seq) || 0) + 1));
// A task's cycle is running somewhere: this app, or another computer's, which leaves cycleStartedAt.
export const cycleRunning = (task, runningHere) => !!runningHere || !!str(task && task.cycleStartedAt);
