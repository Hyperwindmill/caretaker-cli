# caretaker-tasks roadmap

Written 2026-12-13. Each phase is one slice: built, shown working in the
installed app, then the next. The order is a proposal, not a commitment.

## Where it stands

Working in the installed app (Linux), seen by the owner:

- Board on the artifact database: projects, tasks, checklist, thread, Markdown.
- Task buttons (Activate, Pause, Unblock, Archive) and the project form.
- Desktop app with tray; closing the window hides it.
- Cycles as headless `claude -p` processes: plan, develop, review, one model
  per role, models read from Claude Code's config.

Built, not yet seen working: the automatic queue (Auto-run), and failed cycles
blocking their task.

Not checked by anyone: installing the plugin from the marketplace; macOS.

## Facts the next phases rest on

Probed on 2026-12-13 with Claude Code 2.1.337:

- A `claude -p --session-id <uuid>` run writes its transcript to
  `~/.claude/projects/<encoded dir>/<uuid>.jsonl` while it runs. It is not
  listed among the CLI's live sessions and cannot be attached to, but
  `claude --resume <uuid>` continues it afterwards.
- A `claude --bg` session is listed, has a state, and can be attached to from
  a terminal. Whether it can return a structured result is not verified.
- Neither shows up in the desktop app's session list. The desktop app has a
  link, `claude://resume?session=<uuid>`, that imports a CLI session; found in
  its code, not yet opened.
- No artifact capability starts a desktop session: only a session can.

## Phase 1: cycles are real sessions

A cycle stops being a process that leaves only a note.

- Run each cycle with a session id the app chooses, saved to disk.
- Record the cycle on the task: session id, role, model, start, end, outcome.
- On each cycle in the thread: "Open in Claude" (the import link) and the
  `claude --resume <id>` command to copy.
- First thing to check: that the import link opens the session in the desktop
  app. If it does not, the copyable command is the whole feature.

## Phase 2: the transcript in the board

The owner follows a cycle from the board, as in Caretaker's cycle view.

- The session is a file on disk, so the board reads it: no streaming.
- Poll the file only while its task is open, and only for the cycle in view.
  A finished cycle is read once.
- Render the records like the thread: assistant text, tool calls as compact
  chips, results collapsed.
- One mechanism for running and finished cycles, and for any runner that
  writes the same file.
- To settle: the file-read size cap of the desktop API (a long transcript
  needs reading from the end), and how the project directory is encoded in the
  path.
- Following is read-only. To step in: Stop, post a message, Run; or resume the
  session in Claude.

## Phase 3: worktree, branch, push

Parity with Caretaker's isolation. Done by the app with its own git commands,
not by the agent.

- One worktree and branch per task, created at the first cycle when the
  project directory is a git repository.
- A commit after every cycle.
- Push when the project is configured for it: after each commit, and required
  before `done`. A failed push blocks the task.
- The reviewer reads the branch's diff, not the working tree's.
- Discard and delete remove the worktree; the branch stays.
- Project settings: setup and teardown commands, as in Caretaker.

## Phase 4: more than one cycle at a time

- One cycle per directory instead of one per app, with a configurable limit.
- With worktrees, several tasks of the same project at once.
- Tray and counters for several cycles.

## Phase 5: the external planner

- The app polls the planner (protocol v1) through a child process, applies the
  envelopes to the database with its own code, and answers.
- The same routes as a Caretaker instance, so a planner sees both alike.
- The registration token stays in a local file, never in the database.

## Later, undecided

- Stepping into a running cycle (`claude --bg` and `claude attach`).
- Caretaker CLI as a runner for agents of other providers, per role.
- Creating and deleting tasks and projects from the board.
- Windows.
- Where this stops: each phase brings the plugin closer to Caretaker itself.
  What it keeps that Caretaker does not is that it needs nothing but Claude.
