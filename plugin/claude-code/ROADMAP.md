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

- Phases 1 and 2 below: cycles as sessions, their cards on the thread, the
  cycle view. Seen in a browser with a fake app; the transcript rules ran over
  a real cycle's output.
- The automatic queue (Auto-run), and failed cycles blocking their task.
- Stop cycle leaving the task as it was.
- An agent relayed to an installed Caretaker. `caretaker-cli` 0.43.0 has what
  it needs (`run --dir`, `--read-only`, `--unattended`, the prompt on stdin),
  and those were run for real from a terminal; no cycle has gone from the
  board to Caretaker yet.

## Next

1. See the list above working, one item at a time, and fix what breaks: Stop,
   a cycle on a Caretaker agent, Auto-run. (Seen
   on 2026-12-13: a task ran to `done` with its three cycle cards and their
   transcripts on disk, and "Open in Claude" opened a cycle's session.)
2. Of phase 3, still to see in the installed app: push, a failing bootstrap,
   Discard worktree.
3. Phase 5 below.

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
Phases 1 to 4 are built; these are the places the others start from.

- **Phase 5.** Built: the routes are the pure `handle` in
  `orchestration-rules.js`, over the document functions of `data.js`.

## Phase 1: cycles are real sessions (built)

- Each Claude Code cycle runs with a session id the app chooses
  (`--session-id`), so `claude --resume <id>` continues it. Run for real: a
  session started this way was resumed and remembered its work.
- Each cycle is a `cycle` message on the thread (`messages/c-<session id>`):
  role, agent, runner, directory, start, end, outcome, tool calls. Outcomes
  use Caretaker's names. A cycle cut short by closing the app is marked
  `aborted` at the next start.
- In the opened cycle: the `claude --resume` command to copy, and "Open in
  Claude" (`claude://resume?session=<id>`).
- The app's window refuses a `claude://` link ("cannot open this link here",
  seen 2026-12-13), so the button hands the link to the system (`xdg-open`,
  `open`), in a session of its own: launched as a plain child of the app's
  shell, the link never reached the running Claude. Seen working from the
  installed app on Linux (2026-12-13); macOS not checked.

## Phase 2: the transcript in the board (built)

As in Caretaker: one card per cycle on the thread, which opens the cycle in the
whole pane with a way back to the task; never inline. A task opened while its
cycle runs opens on that cycle.

- The app keeps the transcript itself, from what the process prints: the
  prompt, the agent's text, each tool call with its result (long ones cut),
  one JSON line each in `~/.claude/caretaker-tasks/cycles/<session id>.jsonl`.
  Claude Code's own session file was the first idea and was dropped: it is not
  a documented format, weighed 540 KB for a three-line cycle against the 0.5 KB
  kept here, and the desktop API reads a file whole or not at all.
- A running cycle is drawn from memory as its events arrive, with no polling;
  a finished one is read from its file once.
- The same mechanism serves a Caretaker agent, whose cycle prints only its
  final answer.
- Left aside: removing transcript files. It belongs with deleting a task,
  which the board does not have yet (only Archive): deleting a task removes
  its messages, its cycle cards and their files, as Caretaker's task delete
  removes the cycle sessions; archiving keeps them.
- Left aside: reading a transcript on another computer (the files are local).

## Phase 3: worktree, branch, push (built)

Caretaker's isolation, reduced. The app runs the git commands (`git.js`), never
the agent; names, timeouts and order are Caretaker's (`lib/task_git.ts`).

- One worktree and branch per task, made at the first cycle when the project
  directory is in a git repository, under `~/.caretaker-tasks/worktrees/`
  (not under `~/.claude/`: Claude Code refuses to edit files there, seen in a
  real run). A project below the repository's root works in the same
  sub-directory of the worktree.
- Bootstrap commands once in a new worktree (each entry its own shell, stop at
  the first failure, which blocks the task; run again after a failure).
- A commit after every cycle, stopped and failed ones included.
- Push to `origin` when the project says so: after each commit a failure is a
  note, before `done` it blocks the task and keeps the worktree.
- The reviewer is told to read `git diff <base>..HEAD`.
- At `done`: teardown commands (all run, failures are a note), then the
  worktree is removed; the branch stays. Discard worktree does the same by
  hand, and stops at a failed push.
- Checked: the rules by tests; `git.js` against a real repository, a real
  origin and real commands, outside the app; the whole flow in a browser with a
  fake app.
- Seen in the installed app (2026-12-13): a task ran to `done` in its own
  worktree, with bootstrap and teardown run there, one commit on its branch,
  the worktree removed and the owner's working tree untouched. Not seen there:
  push, a failing bootstrap, Discard worktree.

Left aside, on purpose:

- Docker isolation, the rest of it. Built: a project's `dockerImage` gives each
  task in a worktree a container (`docker.js`, rules `dockerRunArgs`,
  `dockerExecArgs`, `dockerBlock`, `containerPath`); bootstrap, teardown and a
  Caretaker agent's shell run in it. Seen: the module against real Docker on
  Linux, the whole chain in a browser with a fake app, and one task in the
  installed app (2026-12-13: bootstrap failing and then passing in the
  container, a Caretaker developer whose shell answered from the container,
  container and worktree removed at done). Not seen in the app: teardown, a
  stopped container started again, Discard worktree. A Claude Code developer is built too (the hook and
  allowlist of Caretaker, through `--settings`; `|| exit 2` makes a hook that
  cannot run refuse the command): seen with a real Claude Code and a real
  container outside the app, from a folder with a space in its name, the
  broken-hook case included, and in the installed app (2026-12-13: one task
  to done, the developer's shell answering from the container). A Dockerfile as the
  image is built (seen: a real `docker build`, run and exec with the board's
  own arguments, from a folder with a space; not seen in the installed app).
  Missing: Caretaker agents on ACP, a hook that does not need `node`.
- Remote-backed projects: cloning and pulling the repository, a token of the
  project's own. The directory is the repository as the owner keeps it, and a
  push uses the owner's own git credentials.
- A reused branch is taken as it is; Caretaker also fast-forwards it to
  `origin`'s and refuses a diverged one.
- Teardown on task deletion, which comes with deleting tasks.
- The settings in the repository (`.caretaker/project.json`).
- A cycle run by the master session in a git project: the skill sends it to
  the app's Run when the task has no worktree yet.

## Phase 4: more than one cycle at a time (built)

- The running cycles are a map by task (`app.cycles`); what may start is the
  pure `runBlock` in `rules.js`: one cycle per task, one per directory, and at
  most `settings/board.maxCycles` at once (default 2, up to 6; "Cycles at
  once" under the task list).
- A cycle holds its project's directory while it makes its worktree and runs
  the bootstrap, then only the worktree. So tasks of one git project run side
  by side, and a project outside git runs one cycle at a time.
- The queue fills every free slot, skipping what cannot start now. Run on a
  task says why when it cannot start.
- The tray lists every running cycle with its own Stop; the task list marks
  the tasks whose cycle is running.
- Checked: the rules by tests; in a browser with a fake app, two and three
  cycles at once, the limit, the busy directory, Stop on one of them, the
  queue never above the limit; `git.js` with four tasks committing at once in
  one real repository.
- Seen in the installed app (2026-12-13): two tasks of one git project ran
  planner, developer and reviewer side by side, each in its own worktree, to
  `done`; the two branches merged without conflict. Not seen there: the limit
  reached, a project outside git, Stop on one of several.

Left aside:

- Git commands of different tasks in one repository are not serialized beyond
  the first cycle. Git's own locks held in the real-repository check; a lock
  around `worktree add` / `worktree remove` if one ever fails.
- A limit per project, or per agent (Caretaker has none either).
- A cycle run by the master session is not counted: the skill's rule (never
  two cycles in one directory) is still the master's to keep.

## Phase 5: the external planner (built)

Built in one pass, Caretaker's client reduced (`orchestration-rules.js`, tested
with the cases of Caretaker's own `orchestrator_core.test.ts` and
`orchestrator.test.ts`): register, poll, a ledger so that no message is applied
twice, approve/auto, the early poll, recovery of a message cut by a restart.
Seen: the rule tests; the client through a real `curl`, started as the app
starts it, against Caretaker's reference orchestrator (register, a read, a
change approved, an undocumented route refused, a 100 KB answer, the planner
gone); the whole round in a browser with a fake app and a fake planner; the
installed app on Linux against Caretaker's reference orchestrator (registered,
a read answered, a task created after the owner's Approve, both results
delivered). Not seen: a planner that is not the reference one; the auto
policy, Reject and the other routes in the installed app; Windows.

Left aside, each answered `400` today: agents, phase gates and time budget per
task; remote-backed projects. SDD is the project's (`sddEnabled`): seen with
a real Claude Code planner, which wrote its `.md` and was refused a `.js` and
a shell command; a Caretaker planner gets `run --read-only --sdd`, covered by
tests only. Also: the ledger and the token are plain
files readable by the owner only (Caretaker encrypts them); two installed apps
on one board are two instances that both apply what they are sent, and could
give two messages of a thread the same number.

- The app polls the planner (protocol v1) through a child process, applies the
  envelopes to the database with its own code, and answers.
- The same routes as a Caretaker instance, so a planner sees both alike.
- The registration token stays in a local file, never in the database.
- **Version.** Caretaker's version is the plugin's reference version too: the
  board follows the routes and the protocol of that release. Two things come
  from it:
  - the board shows it at the bottom left, where Caretaker's own interface
    shows `v<current>`;
  - the registration with the planner sends it in `version` with a suffix that
    tells the board from a full Caretaker: `-tasks` (`0.44.0-tasks`), noted
    in `docs/orchestration-protocol.md`.
  The plugin's version is Caretaker's, written at release by
  `scripts/sync-plugin-version.mjs` into `plugin.json` and into the board's
  `version.js`, which the board shows.

## Projects worked on by a Claude Project (built)

A project with `executor: "claude-project"` is the Claude Project's: the app
starts nothing for it (`isClaudeProject` and `runBlock` in `rules.js`, so Run,
the queue and the chain refuse its tasks before any worktree, container or
bootstrap), and the task offers its brief to copy (`projectBrief`, the role's
`cyclePrompt` without this computer's worktree, container or permission mode).
The coordinator's side is the `project-coordinator` skill: the project's
brief and role prompts, one thread per cycle told its role, the coordinator as
the only writer of a task's status (`cycleThread`, `cycleChain`), the phase
rules of `cycleOutcome` restated as instructions. Built on 2026-12-20 after a
trial in which a project thread wrote a task from `draft` to `done` by hand.
To see: a coordinator setting up the brief, and one task through plan, develop
and review in threads; whether a coordinator loads the plugin's skill. To
decide: whether the board shows a task's `cycleThread` and `pullRequestUrl`.

## Nice to have

- A Caretaker agent's cycle seen as it runs. Today `caretaker-cli run` prints
  one final blob, so the cycle view shows only the answer. It needs a run mode
  in the CLI that prints its events as they happen, one JSON object per line,
  more or less as `claude -p --output-format stream-json` does: the agent's
  text, each tool call, each result, then the final result. On the board,
  `slimEvent` in `rules.js` is the one place that reads a process's events.

## Later, undecided

- Stepping into a running cycle (`claude --bg` and `claude attach`).
- Creating tasks, and deleting tasks and projects, from the board.
- Windows and macOS, seen. Every command is a program with its arguments
  (`cycleCommand`, `git.js`), and `platform.js` is the one module that knows
  the system; how each system starts a program is the pure `startPlan` in
  `rules.js`, tested. Linux is seen working. macOS takes Linux's path (a login
  `bash`), with `open` for links. The Windows path is written from the desktop
  API's description (`.exe` started directly, an npm `.cmd` script through
  `cmd.exe` with its arguments escaped, owner's lines in `cmd.exe`, `where`
  to find a program) and has never run. Known on Windows before anyone tries:
  a line break inside an argument to a `.cmd` script becomes a space (an
  agent's multi-line instructions, when `claude` is an npm install rather
  than the native one); the no-prompt switches of a push are not set.
- Where this stops: each phase brings the plugin closer to Caretaker itself.
  What it keeps that Caretaker does not is that it needs nothing but Claude.
