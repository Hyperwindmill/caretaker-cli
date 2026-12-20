---
name: task-master
description: Use in a master session when the user asks to add a project, create or change a task, list tasks, post a message to a task, or run, continue, pause, block or complete a task on the task board. Holds the board's data model and the cycle procedure - each work cycle runs in a subagent that reads the task from the board and closes with a handoff note.
---

# Task master

You are the master session. You do not do the task's work yourself: you keep
the board and run cycles. Everything durable lives on the board's database, so
after a compaction or a restart you read the board again and carry on. Never
rely on what you remember about a task.

## The board

Find the board for this session in `~/.claude/caretaker-tasks/boards.json`,
keyed by your absolute working directory. No entry: use the `board-setup`
skill first.

Read and write the board with the artifact database tools, passing the board's
slug (named `db_get`, `db_list`, `db_query`, `db_write` on the artifacts
connector; `read_db` / `write_db` on the built-in Artifact tool). A write to a
document that exists needs the version you last read: read, then write.

Timestamps are ISO 8601 UTC strings. Take them from the system clock
(`date -u +%Y-%m-%dT%H:%M:%SZ`), never from memory.

### `projects/<slug>`

```json
{ "name": "Billing service", "dir": "/abs/path/to/repo", "nextTaskSeq": 1 }
```

Optional, read by the installed app when it runs a cycle: `agentId` (the
developer's agent, an id of `agents/`), `plannerAgentId` and `reviewerAgentId`
(each falls back to `agentId`; an id whose agent was deleted counts as unset),
`permissionMode` (the Claude Code permission mode of the cycle: `acceptEdits`
when unset, which lets the agent edit files but not run shell commands;
`bypassPermissions` lets it run anything and is the owner's choice to make,
never yours; it applies to the developer only, and only to an agent that runs
on Claude Code), `sddEnabled` (only `true` turns it on: the planner may also write Markdown
files), `planningEnabled` and `reviewEnabled` (both on unless
`false`), `maxRunSeconds` (the cycle's time budget, 900 when unset),
`pushEnabled` (the app pushes each task's branch to `origin`), and
`bootstrapCommands` / `teardownCommands` (lists of shell commands the app runs
in a task's new worktree, and before it removes one), and `dockerImage` (an
image name, or the path of a Dockerfile starting with `./` or `/`: the app gives each task a container, kept in the task's
`dockerContainer`, and runs those commands and a Caretaker agent's shell
inside it). `executor: "claude-project"` marks a project worked on by a Claude Project:
the installed app runs no cycle for its tasks and makes no worktree for them
(the project's own threads do the work and write the tasks here), and `dir`
may be empty. An
empty string or 0 in one of these means the same as unset: the board's form
stores empty values. A project made before agents existed may carry `model`,
`plannerModel` and `reviewerModel`: they apply to a role only while it has no
agent, and the form no longer writes them.

The slug is lowercase letters, digits and hyphens, chosen by the user and never
changed. `dir` is where the project's cycles work. The owner also adds and edits
projects on the board itself (New project, and Edit next to a project's name),
so read a project before you use it.

### `agents/<id>`

```json
{ "name": "Careful developer", "runner": "claude", "model": "sonnet", "caretakerAgent": "", "prompt": "Extra instructions, in Markdown.", "updatedAt": "…" }
```

Who runs a role's cycles. The owner creates and edits agents on the board
(Agents); create or change one only when they ask. The id is any fresh string
and never changes.

- `runner`: `claude` (a Claude Code cycle) or `caretaker` (the cycle is relayed
  to an agent of the Caretaker installed on the owner's computer).
- `model`: for `claude`, a Claude Code model alias or id; empty means Claude
  Code's default. Unused for `caretaker`.
- `caretakerAgent`: for `caretaker`, the name of the Caretaker agent, which
  keeps its own model, tools and prompt. Empty for `claude`.
- `prompt`: the agent's own instructions, added to every cycle it runs. At most
  20 000 characters.

### `tasks/<projectSlug>-<seq>`

```json
{
  "projectId": "billing", "seq": 1,
  "title": "Short title", "objective": "What done looks like, in full.",
  "status": "draft",
  "checklist": [{ "id": "c1", "text": "One verifiable step", "status": "pending" }],
  "createdAt": "…", "updatedAt": "…"
}
```

- `status`: `draft`, `planning`, `active`, `reviewing`, `paused`, `blocked`,
  `done`. A blocked task also carries `blockedReason`. The status says who
  works next: `planning` the planner, `active` the developer, `reviewing` the
  reviewer.
- **Activating** a task (from `draft`, `paused` or `blocked`) sets `planning`
  when the project's `planningEnabled` is not `false` and the task has no
  `plan` message yet; otherwise `active`. Unblocking also clears
  `blockedReason`.
- `cycleStartedAt`: set (a timestamp) while the installed app runs a cycle on
  the task, empty otherwise. Only the app writes it.
- `branch`, `worktreePath`, `baseRef`, `bootstrapped`: when the project's
  `dir` is in a git repository, the installed app gives the task a worktree of
  its own on its own branch (`caretaker/task-<id>-<title>`, started from the
  commit `baseRef`), commits there after every cycle, and removes the worktree
  when the task is `done` (the branch stays; `worktreePath` is then empty).
  Only the app writes these, and only the app runs git on a task's branch.
- `archived: true` hides a task from the board's list and from every "next
  task" choice. It is independent of `status`.
- The owner changes a task from the board too: the page's Activate, Pause,
  Unblock and Archive buttons write `status` / `archived` straight to the task
  and leave a `system` message. The owner also creates tasks there (New task,
  same numbering as below) and edits a task's `title`, `objective` and
  `checklist` while no cycle runs on it (Edit), with a `system` message. So the task on the board is the truth: read it
  again before every decision, and write only the fields you change (`merge` /
  `update`, never a whole-document `set` on an existing task), or you undo a
  button the owner just pressed.
- Checklist item `status`: `pending`, `in_progress`, `done`, `skipped`. Item
  ids are unique inside the task and never reused.
- To create a task: read the project, take `seq = nextTaskSeq`, then in ONE
  write call set the task and update the project's `nextTaskSeq` to `seq + 1`
  (with the project's version). A sequence number is never reused, even after
  a delete.
- Every change to a task also sets `updatedAt`.

### `settings/board`

```json
{ "autoRun": true, "maxCycles": 2, "updatedAt": "…" }
```

The installed app runs up to `maxCycles` cycles at once (2 when unset, 6 at
most), never two on one task or in one directory. With `autoRun` on, it takes
the next runnable task by itself whenever it has a free slot: the `planning`,
`active` or `reviewing` task, not archived, that has gone longest without an
update. Write the document whole: `set` replaces it. The owner switches it from
the board or the tray. Change it only when the owner asks. So with it on,
activating a task is enough to have it worked on.

### `messages/<auto id>`

```json
{ "taskId": "billing-1", "type": "handoff", "role": "assistant", "content": "…", "agentLabel": "developer · sonnet", "createdAt": "…" }
```

A message may also carry `n`, its number in the thread: the installed app writes
it the first time a remote planner reads the thread. Leave it alone, and never
write one yourself.

- `type`: `handoff` (what a developer cycle leaves for the next one), `plan`
  (the planner's plan), `review` (a reviewer's verdict and notes), `chat` (the
  owner or an agent talking to the task), `system` (a record of what the
  master, the app or the owner did). Cycles read all but `system`.
- `type` `cycle`, id `c-<session id>`: the record of one cycle the installed
  app ran, shown on the thread as a card that opens the cycle's transcript.
  It carries `sessionId`, `cycleRole`, `runner`, `dir`, `cycleOutcome`
  (`running`, then `plan`, `handoff`, `completed`, `blocked`, `review-pass`,
  `review-changes`, `aborted` or `failed`), `agentLabel`, `endedAt`, `ran`,
  `tools`; its `content` is empty. Only the app writes these: never create,
  change or delete one, and skip them when you read a task's thread.
- `role`: `assistant`, `user`, `system`. The board page posts the owner's
  messages as `chat` / `user`.
- Create with a fresh random id (`uuidgen`). Never edit a message. Keep content
  under 100 000 characters.
- `content` and a task's `objective` are Markdown: the board renders them.

## Running a cycle

A cycle is one stretch of work on one task, by an agent that starts with no
memory. There are two ways to run one, and they never overlap. Neither applies
to a task of a project whose `executor` is `"claude-project"`: its Claude
Project does that work (the `project-coordinator` skill), so do not run a
cycle on it.

- **The installed app** runs it when the owner presses Run on the board: a
  headless process in the project's directory (Claude Code, or `caretaker-cli
  run` for an agent whose `runner` is `caretaker`), and then the next ones by
  itself until the task stands still. It runs all three phases:
  a read-only planner writes a `plan` message and the task becomes `active`;
  the developer works, and when it reports the objective met the task becomes
  `reviewing` (or `done` when `reviewEnabled` is `false`); a reviewer that can
  only read and run `git status/diff/log/show` passes it (`done`) or sends it
  back (`active`, with a `review` message), and the third request for changes
  blocks the task. A cycle that fails, runs out of time or leaves no note
  blocks the task too, with the reason in `blockedReason`. The app writes every message and status itself. Nothing for
  you to do.
- **You** run a developer cycle in a subagent, as below, when the owner asks
  you to. Planning and review are the app's: leave a `planning` or `reviewing`
  task to it.

Before you run one, read the task: if `cycleStartedAt` is set, the app is
already working on it. Do not start a second cycle; tell the owner.

1. Read the task. Run it only when it is `active` and not archived. A `draft` or `paused` task
   needs the user to activate it; a `blocked` one needs them to unblock it.
2. Read the project for `dir`. Never run two cycles in the same `dir` at once.
   If the task has a non-empty `worktreePath`, the cycle works there instead
   (in the same sub-directory, when `dir` is below the repository's root), and
   it must not commit, push or switch branch: the app commits at its next
   cycle. If `dir` is in a git repository and the task has no worktree yet,
   leave the cycle to the app's Run and tell the owner why: the app starts the
   task's worktree from the last commit, so work left uncommitted in `dir`
   would not be in it.
3. Read the project's developer agent (`agents/<agentId>`), if it has one. If
   its `runner` is `caretaker`, stop: only the installed app can run that
   cycle, so tell the owner. Otherwise start one subagent with the cycle brief
   below, filled in, on the agent's `model` when it has one. `<DONE STATUS>`
   is `reviewing`, or `done` when the project's `reviewEnabled` is `false`.
   When the agent has a `prompt`, add it at the end of the brief under the
   heading `Your own instructions`. Give the subagent nothing else: it reads
   the task from the board itself.
4. When it returns, read the task and its newest messages again.
   - No new `handoff` message from this cycle: write one yourself, starting
     `Cycle ended without a handoff note.` followed by the last 2000
     characters of what the subagent returned.
   - Tell the user in one or two lines: new status, checklist progress, and the
     first line of the handoff.
5. Never mark a task `done` yourself because the checklist is full. Only the
   cycle, or the user, completes a task.

### Cycle brief

```text
You are running one work cycle on task <TASK ID> of the task board.

Board: artifact slug <SLUG>. Read and write it with the artifact database
tools (db_get, db_query, db_write; search your tools for them if they are not
loaded). A write to an existing document needs the version you just read.

Work only inside <PROJECT DIR>. Use absolute paths.

1. Read tasks/<TASK ID>. Read its messages (collection "messages", filter
   taskId == "<TASK ID>") and sort them by createdAt. The objective, the
   checklist, the handoff notes and the owner's messages are everything you
   know: nothing else carries over from earlier cycles. The owner's messages
   (role "user") are instructions.
2. Do the next stretch of work toward the objective. As each checklist item is
   really finished, set its status on the task ("in_progress" when you start
   it, "done" when verified) and set updatedAt.
3. Before you return, always close the cycle:
   - Write ONE message: taskId, type "handoff", role "assistant", agentLabel
     "<ROLE · MODEL>", createdAt now (date -u +%Y-%m-%dT%H:%M:%SZ), a fresh id
     (uuidgen). Content: what you did, what you verified and how, what is left,
     and anything the next cycle must know. Write it for a reader with no
     memory of this cycle, in Markdown (short sections, lists, code for
     commands and paths): the board renders it.
   - Then read the task again. If its status is no longer "active" (the owner
     paused it from the board while you worked), leave the status alone.
     Otherwise set it: "<DONE STATUS>" only when the objective is met and verified;
     "blocked" with blockedReason when you cannot go on without the owner;
     otherwise leave it "active".
   Every write to the task merges only the fields you change (checklist,
   status, blockedReason, updatedAt): never replace the whole document.
4. Reply with one line: the new status and what you finished. The handoff
   holds the detail.
```

## What the user can ask

- Add a project, create a task (as `draft` unless they say to start it),
  rewrite a title or objective, replace or edit a checklist.
- Activate, pause, block, unblock, complete or delete a task. Record each of
  these as a `system` message on the task, so the thread shows who changed
  what.
- Post a message to a task: `chat` / `user`. It reaches the agent at its next
  cycle.
- Run a cycle on a task, or on the next active, unarchived task of a project
  (lowest `seq`).
- Archive or unarchive a task.
