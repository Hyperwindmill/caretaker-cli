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
- The page as several files (ES modules), and the section navigation (Tasks,
  Projects, Agents).
- Agents: a model and own instructions per role, their names on the thread. A
  task ran plan, develop, review to `done` on the three suggested agents.

Built, not yet seen working in the installed app (on 2026-12-13 the rules of
`rules.js` drove real processes outside the app, in scratch repositories: a
plan, develop, review chain on the suggested agents ended `done`; so did a
plan and develop chain on a Caretaker agent; a killed cycle left its task as
it was. What the app adds, starting the process, saving to the database, the
tray, is what remains to see):

- The automatic queue (Auto-run), and failed cycles blocking their task.
- Stop cycle leaving the task as it was.
- An agent relayed to an installed Caretaker. `caretaker-cli` 0.43.0 has what
  it needs (`run --dir`, `--read-only`, `--unattended`, the prompt on stdin),
  and those were run for real from a terminal; no cycle has gone from the
  board to Caretaker yet.

## Next

1. See the list above working, one item at a time, and fix what breaks: Stop,
   a cycle on a Caretaker agent, Auto-run.
2. Phase 1 below.

Not checked by anyone: installing the plugin from the marketplace; macOS.

## Design rules

- **The design is Caretaker's, reduced.** Where something goes on the board,
  and how it opens, follows what Caretaker's own task screen does today. A new
  placement is decided by looking there first.
- **No permission settings of the plugin's own.** A Caretaker agent has its
  fine-grained tool policy in Caretaker; Claude Code is configured on its own
  side. The board passes a mode through and adds nothing (no command
  allowlists).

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

## Where each phase plugs in

The board's code is split by concern (see the README's Development section).
Nothing below is built; these are the places each phase starts from.

- **Phase 1.** `cycleCommand` in `rules.js` builds the `claude -p` line and
  today passes `--no-session-persistence`: the session id goes there. A
  Caretaker agent's line is built by the same function and has no session to
  resume: phases 1 and 2 are for Claude Code cycles unless `caretaker-cli run`
  gains a session of its own.
  `runCycle` in `cycle.js` creates the cycle record (`app.cycle`), which is
  where the id is chosen. `cycleEnd` in `rules.js` returns the message a cycle
  leaves on the thread: the cycle's record (session id, role, model, start,
  end, outcome) is written with it, and `renderThread` in `render.js` draws it.
- **Phase 2.** The cycle's card is drawn by `renderThread` in `render.js`;
  opening it is one more state of the detail pane, next to the task and the
  forms (`renderDetail`). The transcript reader starts when the view opens and
  stops when it closes, reading through `app.desktop.fs`. Turning transcript records into thread items is a pure
  function, so it belongs in `rules.js` with tests.
- **Phase 3.** In `runCycle`, `cwd: project.dir` is the one place a cycle's
  directory is chosen: the worktree is created before it. In `finishCycle`,
  between `cycleEnd` and the two writes, is where commit and push go; a failed
  push changes the patch to `blocked` there. The reviewer's brief and tools are
  `ROLE_BRIEF` and `GIT_READ_TOOLS` in `rules.js`. New project settings are
  fields of the form in `project-form.js`, saved by `saveProject`.
- **Phase 4.** "One cycle at a time" is the single slot `app.cycle` in
  `state.js`. It is read by `runCycle`, `stopCycle` and `finishCycle`, by
  `pump` in `queue.js`, by the buttons and the cycle line in `render.js`, and
  by `setTray` in `desktop.js`. It becomes a map keyed by directory, and
  `nextTask` in `rules.js` takes the busy directories as one more argument.
- **Phase 5.** `data.js` is the only module that talks to the database: the
  planner's envelopes are applied through it.

## Phase 1: cycles are real sessions

A cycle stops being a process that leaves only a note.

- Run each cycle with a session id the app chooses, saved to disk.
- Record the cycle on the task: session id, role, model, start, end, outcome.
- On each cycle in the thread: "Open in Claude" (the import link) and the
  `claude --resume <id>` command to copy.
- First thing to check: that the import link opens the session in the desktop
  app. If it does not, the copyable command is the whole feature.

## Phase 2: the transcript in the board

The owner follows a cycle from the board, as in Caretaker's cycle view: the
thread shows one card per cycle, and the card opens the transcript in the full
pane, with a way back to the task. The transcript is never inline in the
thread.

- The session is a file on disk, so the board reads it: no streaming.
- Poll the file only while its task is open, and only for the cycle in view.
  A finished cycle is read once.
- In the opened view, render the records as a conversation: assistant text,
  tool calls, results collapsed. A task whose latest cycle is running opens on
  that cycle, as in Caretaker.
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
- Creating tasks, and deleting tasks and projects, from the board.
- Windows.
- Where this stops: each phase brings the plugin closer to Caretaker itself.
  What it keeps that Caretaker does not is that it needs nothing but Claude.
