# Project teardownCommands for task worktrees — design

Date: 2026-12-02

## Problem

`bootstrapCommands` lets a project prepare each task worktree (install deps,
create per-worktree databases, reserve ports). Nothing undoes it. A project that
gives every worktree its own databases on a shared PostgreSQL (bootstrap
`sh dev/worktree-env.sh`) piles up databases forever, because the worktree is
removed without a chance to run `sh dev/worktree-env.sh --drop`.

## Decision

Add an optional `ProjectConfig.teardownCommands?: string[] | null`, the
counterpart of `bootstrapCommands`. Same shape, same execution place, opposite
failure policy.

### Semantics

- **Where.** Each entry is a separate shell invocation in the **same directory
  bootstrap runs in**: the agent working dir inside the worktree
  (`agentDirIn(worktreePath, projectWorkingDir(project))` — the worktree root
  unless the project points at a sub-directory of its repo; falls back to
  `worktreePath` when that resolution fails, e.g. the project dir is gone).
  Inside the task container (`docker exec … sh -lc`) when `task.dockerContainer`
  is set, otherwise `/bin/sh -c` with `commandEnv()`. Shell state does not carry
  across entries.
- **When.** Once, in order, right before the worktree is removed, at every point
  that removes it:
  - DONE with the review gate off (heartbeat post-run git step),
  - review gate turned off while `reviewing` (`runReviewCycle` early branch),
  - review `PASS` (`runReviewCycle` finalize branch),
  - manual discard: `POST /api/tasks/:id/discard-worktree` and
    `mcp__task__task_discard_worktree`,
  - task deletion: `DELETE /api/tasks/:id` and `mcp__task__task_delete`.
- **Order relative to the other removal steps.**
  - DONE / finalize: after the gating push (`pushOrBlock`) succeeds — a push
    failure blocks the task and keeps the worktree, so its resources must stay
    too — then teardown, then container removal, then worktree removal.
  - Discard: after the WIP commit and the gating push (a failed push aborts the
    discard and keeps the worktree), then teardown, then container removal, then
    worktree removal. This moves the container removal, which today happens
    before the commit, to after the push: on an aborted discard the container now
    survives with the worktree, which is the consistent outcome.
  - Delete: teardown and container removal first, then the existing
    commit / best-effort push / remove. Deletion never keeps the worktree, so
    there is no gate to wait for, and running teardown first makes "exactly once"
    hold by construction across the existing retry-without-push fallback.
  - Teardown always runs **before** container removal, since it may need the
    container.
- **Failures never block.** Every entry runs even if an earlier one failed. A
  failure (command, exit code or timeout, output tail) is recorded as one
  `system` message on the task (human-visible audit; not replayed to agents —
  `filterHandoffMessages` keeps only `chat`/`review`/`plan`) and logged with
  `console.warn`. The worktree is removed anyway. On delete the message is
  deleted with the task, so the console log is the record there.
- **Timeout per entry.** 5 minutes (`TEARDOWN_TIMEOUT_MS`). On the host the entry
  runs in its own process group (POSIX) and the whole group is killed on timeout,
  so a hung grandchild (e.g. `psql` under `sh script.sh`) cannot keep the stdout
  pipe open and stall the scheduler; our ends of the pipes are destroyed and the
  entry settles immediately regardless. Under Docker the `docker exec` client is
  killed by `execFile`'s timeout; the in-container process dies with the
  container, which is removed right after.
- **Idempotency is the project's job.** Teardown may run on a worktree whose
  bootstrap failed half-way, and may run again if a removal is retried after a
  later step failed. Documented in the README.

### Non-goals

- Project deletion (`DELETE /api/projects/:id`) does not remove task worktrees or
  containers today; it does not gain teardown either. Separate gap.
- No teardown for non-git projects (they never get a worktree, and bootstrap is
  worktree-only too).
- No UI for teardown output beyond the task message.

## Shape

- `lib/task_git.ts`: `runTeardown(cwd, commands, dockerContainer?, timeoutMs?)`
  → `TeardownFailure[]` (`{ command, exitCode: number | null, output }`, output =
  last 2000 chars, `exitCode: null` = timed out). Never throws.
- `cli/web/scheduler/task_teardown.ts` (new):
  - `releaseTaskEnv(task, project)` — teardown (when there is a worktree and at
    least one non-blank entry), the failure message, then `removeContainer` and
    `task.dockerContainer = null`. Never throws. Does not save the task.
  - `finalizeTaskWorktree(task, project)` — `releaseTaskEnv` + `finalizeDone` +
    `task.worktreePath = null`. Used by the three DONE sites.
- `discardWorktree(worktreePath, title, push?, beforeRemove?)` gains an optional
  hook called after the push and before `finalizeDone`; the two discard sites
  pass `() => releaseTaskEnv(task, project)`.
- Config surface mirrors `bootstrapCommands`: `caretaker-types`, the
  `POST /api/projects` normalization, `openapi.ts` (`Project` + `ProjectInput`),
  the project settings form in `webview-ui` (`ProjectsTabSettings.tsx`), README,
  CLAUDE.md.
