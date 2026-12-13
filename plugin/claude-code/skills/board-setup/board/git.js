// A task's own git worktree and branch, as in Caretaker: the app runs the git commands, never
// the agent. Installed app only. Names and decisions are in rules.js; this module runs commands.
// No Docker, and no clone or sync of a remote-backed project: the project's directory is the
// repository as the owner keeps it.
import { app } from './state.js';
import { str, sq, taskBranch, worktreePath, workDir, commitMessage, commandList } from './rules.js';

const GIT_MS = 60000; // a local git command
const PUSH_MS = 120000; // Caretaker's NET_TIMEOUT_MS
const BOOTSTRAP_MS = 600000; // per bootstrap entry, as Caretaker
const TEARDOWN_MS = 300000; // per teardown entry, as Caretaker

// One shell command through the login shell (the owner's PATH: version managers, pnpm), in `cwd`.
// Never throws: a command that could not run is a failure with its reason as output.
async function sh(command, cwd, timeout) {
  try {
    const r = await app.desktop.childProcess.exec(`bash -lc ${sq(command)}`, { cwd, timeout });
    // A command killed by the timeout has no exit code.
    return { code: r.signal ? null : r.code, output: `${str(r.stdout)}${str(r.stderr)}` };
  } catch (e) {
    return { code: 1, output: String((e && e.message) || e) };
  }
}
async function git(cwd, args, timeout = GIT_MS, env = '') {
  const r = await sh(`${env}git ${args.map(sq).join(' ')}`, cwd, timeout);
  if (r.code !== 0) throw new Error(`git ${args.find((a) => !/^-|=/.test(a))} ${r.code === null ? 'timed out' : 'failed'}: ${r.output.trim().slice(-600)}`);
  return r.output.trim();
}
const tryGit = (cwd, args) => git(cwd, args).then((out) => out, () => null);

// Each entry is a shell of its own, in the same directory: a `cd` in one does not reach the next.
// Returns the entries that failed; `stopAtFirst` for bootstrap, which is worthless half done.
async function runCommands(dir, commands, timeout, stopAtFirst) {
  const failures = [];
  for (const command of commands) {
    const r = await sh(command, dir, timeout);
    if (r.code === 0) continue;
    failures.push({ command, code: r.code, output: r.output });
    if (stopAtFirst) break;
  }
  return failures;
}

// Where a cycle on this task works. A project outside a git repository works in place (null
// `fields`, no `worktree`). Otherwise the task's worktree, created on its own branch when the
// task has none on disk: then `fields` are what the task must remember, and `created` says the
// project's bootstrap commands are due.
export async function prepareWork(task, project) {
  const dir = str(project.dir);
  const root = await tryGit(dir, ['rev-parse', '--show-toplevel']);
  if (!root) return { dir, worktree: '', fields: null, created: false };
  const prefix = await git(dir, ['rev-parse', '--show-prefix']);
  const kept = str(task.worktreePath);
  if (kept && (await app.desktop.fs.exists(kept))) return { dir: workDir(kept, prefix), worktree: kept, fields: null, created: false };
  const path = worktreePath(await app.desktop.os.homedir(), task.id);
  const branch = taskBranch(task);
  await tryGit(root, ['worktree', 'prune']); // a worktree removed by hand leaves its record behind
  const hasBranch = (await tryGit(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])) !== null;
  // ponytail: a reused branch is taken as it is; Caretaker also fast-forwards it to origin's.
  if (hasBranch) await git(root, ['worktree', 'add', path, branch]);
  else await git(root, ['worktree', 'add', '-b', branch, path, 'HEAD']);
  const baseRef = str(task.baseRef) || (hasBranch ? '' : await git(root, ['rev-parse', 'HEAD']));
  return { dir: workDir(path, prefix), worktree: path, fields: { branch, worktreePath: path, baseRef }, created: true };
}

// The project's bootstrap commands, once in a new worktree, before the first cycle. Returns the
// entry that failed, or null.
export async function bootstrap(dir, project) {
  return (await runCommands(dir, commandList(project.bootstrapCommands), BOOTSTRAP_MS, true))[0] || null;
}
// The project's teardown commands, before a worktree goes: every entry runs, none stops the
// removal. Returns { failures, total }.
export async function teardown(dir, project) {
  const commands = commandList(project.teardownCommands);
  return { failures: await runCommands(dir, commands, TEARDOWN_MS, false), total: commands.length };
}

// Everything in the worktree that is not ignored becomes one commit; nothing to commit is fine.
// The repository's hooks are for the owner's own commits, and its identity is used when it has one.
export async function commitWip(worktree, task) {
  if (!(await git(worktree, ['status', '--porcelain']))) return false;
  await git(worktree, ['add', '-A']);
  const named = (await tryGit(worktree, ['config', 'user.name'])) && (await tryGit(worktree, ['config', 'user.email']));
  const identity = named ? [] : ['-c', 'user.name=Caretaker tasks', '-c', 'user.email=caretaker-tasks@localhost'];
  await git(worktree, [...identity, 'commit', '--no-verify', '-m', commitMessage(task)]);
  return true;
}
// To the repository's own `origin`, with the owner's own git credentials.
// Nobody is there to answer a prompt: a push that would ask for a password fails at once
// instead of hanging until the timeout.
export const pushBranch = (worktree, branch) => git(worktree, ['-c', 'core.askPass=', 'push', '-u', 'origin', branch], PUSH_MS, 'GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="ssh -o BatchMode=yes" ');

// Removes the worktree; the branch stays. Never throws.
export async function removeWorktree(worktree) {
  const common = await tryGit(worktree, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const root = common ? common.replace(/\/\.git\/?$/, '') : '';
  if (root && (await tryGit(root, ['worktree', 'remove', '--force', worktree])) !== null) return;
  await app.desktop.fs.rm(worktree, { recursive: true, force: true }).catch(() => {});
  if (root) await tryGit(root, ['worktree', 'prune']);
}

// The directory of a task that already has a worktree: where its cycles work, and where the
// teardown commands run. The worktree's root when the project's place in it cannot be read.
export async function taskDir(task, project) {
  const prefix = await tryGit(str(project.dir), ['rev-parse', '--show-prefix']);
  return workDir(str(task.worktreePath), prefix || '');
}
