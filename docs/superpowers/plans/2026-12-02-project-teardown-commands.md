# Project teardownCommands — implementation plan

> **For agentic workers:** use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** an optional project-level `teardownCommands` list, run once in order right
before a task worktree is removed (DONE / review finalize, manual discard, task
deletion), never blocking, so per-worktree resources set up by `bootstrapCommands`
are released.

**Spec:** `docs/superpowers/specs/2026-12-02-project-teardown-commands-design.md` — read it first.

**Files:**
`packages/types/src/index.ts`,
`packages/cli/src/lib/task_git.ts` (+`task_git.test.ts`),
`packages/cli/src/cli/web/scheduler/task_teardown.ts` (new, +`task_teardown.test.ts`),
`packages/cli/src/cli/web/scheduler/task_strategy.ts`,
`packages/cli/src/cli/web/server.ts` (+`server.test.ts`),
`packages/cli/src/harness/tools/builtin/task_tools.ts` (+`task_discard_worktree.test.ts`),
`packages/cli/src/cli/web/openapi.ts`,
`packages/webview-ui/src/ProjectsTabSettings.tsx`,
`README.md`, `CLAUDE.md`, `.changeset/`.

## Constraints

- English everywhere. No new dependencies.
- Tests: Node test runner via tsx, co-located `*.test.ts`. Set `process.env.CARETAKER_HOME`
  at **file scope** before importing store modules (existing pattern in `server.test.ts`).
- `pnpm test` does not type-check: run `pnpm -F caretaker-types build` after Task 1, and
  `pnpm -F @hyperwindmill/caretaker-cli typecheck` + `pnpm -F webview-ui build` before each commit.
- One commit per task, never amend/rebase/reset. Commit trailer: the executing model's `Co-Authored-By` line.
- Touch only what the tasks name. Do not reshuffle the surrounding removal code beyond what is written here.

## Task 1 — config field

- [ ] `packages/types/src/index.ts`: after `bootstrapCommands` in `ProjectConfig` add
  ```ts
  /**
   * Shell commands run once, in order, right before a task worktree is removed
   * (DONE, manual discard, task deletion) — the counterpart of bootstrapCommands,
   * e.g. dropping per-worktree databases. A failing command never blocks: the
   * others still run, the failure is recorded on the task, the worktree goes.
   */
  teardownCommands?: string[] | null;
  ```
  then `pnpm -F caretaker-types build`.
- [ ] `server.ts` `POST /api/projects`: destructure `teardownCommands` and normalize it exactly
  like `bootstrapCommands` (array → trimmed non-empty strings, else `null`).
- [ ] `openapi.ts`: `Project.properties.teardownCommands` = `{ type: ['array','null'], items: { type: 'string' }, description: 'Run once, before a task worktree is removed, each in its own shell. Failures never block.' }`; `ProjectInput.properties.teardownCommands` = `{ type: 'array', items: { type: 'string' } }`.
- [ ] `ProjectsTabSettings.tsx`: mirror `bootstrapText` with a `teardownText` state (load from
  `proj.teardownCommands`, reset to `''` on new, split/trim/filter on save, set on both the
  create and the edit object). A `form-group` right after the bootstrap one:
  label `Teardown Commands (one per line)`, `id="project-teardown"`, placeholder
  `'sh dev/worktree-env.sh --drop'`, same textarea styling, help text:
  "Run once, in order, right before a task worktree is removed — task done, manual discard,
  task deletion — to release what bootstrap set up (databases, containers, ports). Same rules as
  bootstrap: one line = one separate shell in the same directory. Unlike bootstrap, a failing
  command never blocks: the other lines still run, the failure is noted on the task and the
  worktree is removed anyway. Each line has a 5-minute timeout. Make them safe to run twice."
- [ ] No other save path validates `bootstrapCommands` (the ws `saveConfig` passes projects
  through; VSCode/TUI have no project form) — nothing else to change. Verify with
  `grep -rn bootstrapCommands packages/*/src`.
- [ ] typecheck + webview build, commit `feat(projects): teardownCommands config field`.

## Task 2 — `runTeardown` in `lib/task_git.ts`

- [ ] Below `runBootstrap` add (import `spawn` from `node:child_process`):
  ```ts
  export interface TeardownFailure {
    command: string;
    /** null = killed by the per-entry timeout. */
    exitCode: number | null;
    /** Last TEARDOWN_OUTPUT_CHARS of combined stdout+stderr. */
    output: string;
  }
  // ponytail: fixed 5-min per-entry timeout; make it configurable if a real project needs longer.
  export const TEARDOWN_TIMEOUT_MS = 5 * 60 * 1000;
  const TEARDOWN_OUTPUT_CHARS = 2000;

  /** Run every teardown entry in order; never throws, never stops early. */
  export async function runTeardown(
    cwd: string,
    commands: string[],
    dockerContainer?: string,
    timeoutMs = TEARDOWN_TIMEOUT_MS,
  ): Promise<TeardownFailure[]>
  ```
  For each trimmed non-blank entry:
  - Docker: `execInContainer(dockerContainer, cwd, cmd, timeoutMs)`; non-zero → failure with
    that exit code and the output tail.
  - Host: a private helper `runShellEntry(cmd, cwd, timeoutMs): Promise<{ exitCode: number | null; output: string }>`:
    `spawn('/bin/sh', ['-c', cmd], { cwd, env: commandEnv(), stdio: ['ignore','pipe','pipe'], detached: process.platform !== 'win32' })`
    (on win32 use `spawn(cmd, { shell: true, … })` instead of `/bin/sh`), accumulate stdout+stderr
    (keep only the last `TEARDOWN_OUTPUT_CHARS * 2` while accumulating), settle once on
    `'exit'` → `{ exitCode: code ?? 1, … }`, on `'error'` (spawn failure, e.g. bad cwd) →
    `{ exitCode: 1, output: err.message }`, on the timer → kill the process group
    (`process.kill(-child.pid, 'SIGKILL')` in try/catch on POSIX, `child.kill('SIGKILL')` on win32),
    `child.stdout?.destroy(); child.stderr?.destroy();`, settle `{ exitCode: null, output: tail + '\n[timed out after Ns]' }`.
    Settle on `'exit'`, not `'close'`: a grandchild holding the pipe would delay `'close'`. Clear the timer on settle.
  - Exit 0 → nothing recorded; anything else → push `{ command: cmd, exitCode, output: tail.trim() }`.
- [ ] Tests in `task_git.test.ts` (same style as the `runBootstrap` test):
  1. Runs all entries in order in `cwd`: `['echo a >> log.txt', 'pwd > where.txt', 'echo b >> log.txt']`
     → `[]`, `log.txt` = `a\nb\n`, `where.txt` = realpath of cwd.
  2. A failing entry does not stop the rest: `['echo 1 >> log.txt', 'echo boom >&2; exit 3', 'echo 2 >> log.txt']`
     → one failure `{ command: 'echo boom >&2; exit 3', exitCode: 3 }` with `output` containing `boom`; log has both lines.
  3. Timeout: `runTeardown(dir, ['sh -c "sleep 30"', 'echo after > after.txt'], undefined, 300)`
     resolves within ~5 s with one failure `exitCode: null`, and `after.txt` exists
     (the nested `sh -c` makes `sleep` a grandchild — proves the group kill / pipe destroy).
     Skip on win32 (`{ skip: process.platform === 'win32' }`).
- [ ] typecheck, commit `feat(tasks): runTeardown runs project teardown entries without blocking`.

## Task 3 — `task_teardown.ts` + wiring

- [ ] New `packages/cli/src/cli/web/scheduler/task_teardown.ts`:
  ```ts
  import { addTaskMessage, type Task } from '../../../store/db.js';
  import type { ProjectConfig } from '../../../types.js';
  import { agentDirIn, finalizeDone, projectWorkingDir, runTeardown } from '../../../lib/task_git.js';
  import { removeContainer } from '../../../lib/docker.js';

  /** Release what a task worktree holds besides its files: run the project's
   *  teardownCommands (in the container when there is one), then remove the
   *  container. Never throws; does not save the task. */
  export async function releaseTaskEnv(task: Task, project?: ProjectConfig | null): Promise<void>
  /** releaseTaskEnv + remove the worktree (branch kept). Clears worktreePath; caller saves. */
  export async function finalizeTaskWorktree(task: Task, project?: ProjectConfig | null): Promise<void>
  ```
  `releaseTaskEnv`:
  1. `commands = (project?.teardownCommands || []).filter((c) => c.trim())`.
  2. If `task.worktreePath && commands.length`: `cwd = project ? await agentDirIn(task.worktreePath, projectWorkingDir(project)).catch(() => task.worktreePath!) : task.worktreePath`;
     `failures = await runTeardown(cwd, commands, task.dockerContainer || undefined)`.
     If any: `console.warn` them, then `addTaskMessage({ taskId: task.id, role: 'assistant', messageType: 'system', content })`
     wrapped in try/catch (never throw), content:
     `Teardown: N of M command(s) failed — the worktree is removed anyway.` followed, per failure, by
     ``\n\n`<command>` — exit <code> | timed out\n```\n<output>\n``` ``.
  3. If `task.dockerContainer`: `await removeContainer(task.dockerContainer)` (never throws); `task.dockerContainer = null`.

  `finalizeTaskWorktree`: `await releaseTaskEnv(task, project); if (task.worktreePath) await finalizeDone(task.worktreePath); task.worktreePath = null;`
- [ ] `lib/task_git.ts` `discardWorktree`: add a 4th optional param `beforeRemove?: () => Promise<void>`,
  called after the push and before `finalizeDone`. Update its comment.
- [ ] `task_strategy.ts` — the three DONE sites (heartbeat post-run `gitTask.status === 'done'`,
  `runReviewCycle` gate-off branch, `runReviewCycle` PASS `else` branch): replace
  `if (x.dockerContainer) { await removeContainer(...); x.dockerContainer = null; } await finalizeDone(x.worktreePath!);`
  plus the later `x.worktreePath = null;` with `await finalizeTaskWorktree(x, project);`, keeping
  `pushOrBlock` before it and the status/updatedAt/save after it. Drop now-unused imports
  (`finalizeDone`, `removeContainer` only if no other use remains — `removeContainer` may still be used elsewhere in the file; check).
- [ ] `server.ts` `POST /api/tasks/:id/discard-worktree`: delete the up-front container block; load
  `config`/`project` as today; call
  `discardWorktree(task.worktreePath, task.title, push, () => releaseTaskEnv(task, project))`;
  in the `catch`, `await saveTask(task)` before returning the 500 (the hook may already have
  cleared `dockerContainer`); success path unchanged (it saves `worktreePath: null` and the cleared container).
- [ ] `task_tools.ts` `taskDiscardWorktreeTool`: same change (hook, save in the error branch).
- [ ] `server.ts` `DELETE /api/tasks/:id` and `task_tools.ts` `taskDeleteTool`: move `loadConfig`/`project`
  lookup above the cleanup, replace the best-effort `removeContainer` block with
  `await releaseTaskEnv(task, project);`, then the existing `if (task.worktreePath) { discardWorktree(push) … retry without push }`
  unchanged (no hook — teardown already ran, so the retry cannot run it twice).
- [ ] Remove `removeContainer` imports from `server.ts` / `task_tools.ts` if now unused.

## Task 4 — tests for the removal paths

Fixture per test file (file-scope `CARETAKER_HOME`): `makeRepo()` (as in `task_git.test.ts`), a
marker file **outside** the repo (`markerDir/teardown.log`), save config with a project
`{ id: 'p', name: 'P', workingDir: repo, agentId: 'a', teardownCommands: [`echo run >> ${marker}`, 'exit 7', `pwd >> ${marker}`] }`
via `saveConfig`, `ensureWorktree(repo, …)` and `createTask({ projectId: 'p', …, worktreePath, branch })`
(fill the required `Task` fields the same way existing tests/routes do). No Docker anywhere.
Assertions per path: marker has exactly one `run` line and the worktree's realpath line (order +
cwd + exactly once), the worktree dir is gone, the branch still exists in `repo`, and — except for
delete — the task has a `system` message containing `exit 7` and `worktreePath === null`.

- [ ] `task_teardown.test.ts`: `finalizeTaskWorktree` (the shared DONE path for all three
  heartbeat/review sites); `releaseTaskEnv` with no worktree runs nothing; with no
  `teardownCommands` writes no message.
- [ ] `server.test.ts`: `POST /api/tasks/:id/discard-worktree` and `DELETE /api/tasks/:id` via
  `createApp(...).request(...)`.
- [ ] `task_discard_worktree.test.ts`: `taskDiscardWorktreeTool` and `taskDeleteTool` (import from
  `task_tools.js`).
- [ ] One discard test with a push that fails (project `repositoryUrl` pointing at a non-existent
  local path, e.g. `join(tmp, 'nope.git')`): the discard returns the error, the marker file does
  **not** exist, the worktree is kept.
- [ ] `pnpm -F @hyperwindmill/caretaker-cli test` green + typecheck, commit
  `feat(tasks): run teardownCommands before every task worktree removal` (Tasks 3+4 together).

## Task 5 — docs + changeset

- [ ] `README.md`: right after the "**`bootstrapCommands` is a list, not a script.**" paragraph add a
  "**`teardownCommands` undoes what bootstrap set up.**" paragraph: run once, in order, right before the
  worktree is removed (task done, manual discard, task deletion); same rules as bootstrap (separate
  shells, same directory, in the container when Docker is active, before the container is removed);
  never blocks — every entry runs, failures are noted on the task, the worktree is removed anyway;
  5-minute timeout per entry; make entries idempotent (may run after a half-failed bootstrap, or twice if a
  removal is retried); example `"teardownCommands": ["sh dev/worktree-env.sh --drop"]` next to a
  matching bootstrap. Also mention it wherever the README lists project fields next to `bootstrapCommands` (grep).
- [ ] `CLAUDE.md` layer 5 (git worktree isolation paragraph, after the bootstrap sentences): one
  paragraph stating the semantics and the order per removal path from the spec
  (DONE: push gate → teardown → container → worktree; discard: commit → push gate → teardown →
  container → worktree, via the `discardWorktree` `beforeRemove` hook; delete: teardown → container →
  commit/best-effort push → worktree), `releaseTaskEnv`/`finalizeTaskWorktree` in
  `scheduler/task_teardown.ts`, `runTeardown` never throws, process-group kill on timeout, `system`
  message on failure. In "State on disk" add `teardownCommands` next to `bootstrapCommands` in the
  project config list.
- [ ] `.changeset/project-teardown-commands.md`:
  ```md
  ---
  "@hyperwindmill/caretaker-cli": minor
  "webview-ui": minor
  "caretaker-types": minor
  ---

  Projects can define `teardownCommands`, run once before a task worktree is removed (task done, discard, deletion) to release what `bootstrapCommands` set up. Failures are noted on the task and never block the removal.
  ```
  (Check the exact package names in each `package.json`.)
- [ ] Commit `docs: teardownCommands`.
