# caretaker-tasks

A task manager for autonomous work in Claude. A master session keeps tasks,
checklists and handoff notes on a board artifact and runs each work cycle in a
subagent.

The plugin has four skills:

- `board-setup` publishes the board, a page plus a document database, as a
  private artifact and records which board belongs to the master session.
- `task-master` holds the board's data model and the cycle procedure: adding
  projects, creating and changing tasks, and running cycles.
- `project-coordinator` lets a Claude Project's coordinator work a board
  project in the app's place, running each cycle in a thread of the project.
- `project-setup` saves that one skill to your claude.ai account, where a
  Claude Project's coordinator can load it.

## Install

This repository is a Claude Code marketplace named `caretaker`
(`.claude-plugin/marketplace.json`). It lists one plugin, `caretaker-tasks`.

```text
/plugin marketplace add Hyperwindmill/caretaker-cli
/plugin install caretaker-tasks@caretaker
```

The board is an artifact with a database, so the session needs the artifacts
connector (the `db_get`, `db_list`, `db_query` and `db_write` tools).

## Use

Work from one directory: the board is linked to the master session's absolute
working directory, in `~/.claude/caretaker-tasks/boards.json`. Ask in plain
language; the skills match on what you ask.

1. **Create a board.** Ask the master session to set up the task board
   (`board-setup`). It publishes the ready-made page (every file of `board/`) unchanged as
   an artifact titled `Caretaker tasks`, declares its database, records the entry in
   `boards.json` and gives you the URL. The board starts empty and private to
   you. If this directory already has a board, it tells you instead of making a
   second one. To move an existing board to the page shipped with the plugin,
   ask it to update the board: the data is kept, because it lives in the
   database.
2. **Add a project.** Open Projects on the board and press New project, or ask for a project with a slug (lowercase letters, digits
   and hyphens, chosen by you and never changed), a name, and the directory
   where its cycles work. It is stored as `projects/<slug>`.
3. **Create a task.** Give a title and an objective that says what done looks
   like, and ideally a checklist of verifiable steps. The task is created as
   `draft` unless you say to start it, with id `<projectSlug>-<seq>`. Ask the
   master session, or press New task under the board's task list and spend no
   tokens on it. Edit in the task's header changes the title, the objective and
   the checklist while no cycle runs on the task; a checklist line left as it
   was keeps its tick.
4. **Activate it.** A `draft` or `paused` task needs you to activate it, and a
   `blocked` one needs you to unblock it. Only an `active` task runs.
5. **Run a cycle.** Ask the master session to run the task, or the next active
   task of a project (lowest `seq`). It starts one subagent that reads the task
   and its messages from the board, works inside the project directory, updates
   checklist items as they are finished, writes a `handoff` message and sets
   the task status. The master then reports the new status, the checklist
   progress and the first line of the handoff. If a cycle leaves no handoff,
   the master writes one itself.

**As a desktop app.** In the Claude desktop app the board installs as an app
("Install as app" in the artifact's menu). Installed, and once you allow it, it
keeps a tray icon and runs cycles itself: Run starts a headless `claude -p` in
the project's directory and carries the task on by itself until it stands
still, Stop cycle (or Pause) ends it, and the app writes every note and status.
A task goes through three phases, each with its own agent and model:

- **Plan.** An activated task starts in `planning`: a planner that can only
  read writes the plan, and the task becomes `active`. The plan can carry the
  task's checklist, one item per step: an item it keeps by id keeps its
  status, the others are new, and what it leaves out is removed. No agent
  writes to the board: the app stores what each cycle's answer says.
- **Develop.** The developer works cycle after cycle, leaving a handoff note
  each time, until it reports the objective met.
- **Review.** The task becomes `reviewing`: a reviewer with no memory of the
  work, able only to read and to run `git status`, `git diff`, `git log` and
  `git show`, passes it (`done`) or sends it back with its notes. The third
  request for changes blocks the task; Unblock grants one more attempt.

**Agents.** The Agents section of the board holds who does the work. An agent
is a name, what it runs on, and its own instructions, which are added to every
cycle it runs:

- **Claude Code**, with a model (the list includes the ones Claude Code offers
  on your plan).
- **Caretaker**, when `caretaker-cli` is installed on the computer: the cycle
  is relayed to one of your Caretaker agents, which keeps its own model, tools
  and prompt. This choice appears only in the installed app, and only where
  Caretaker is found. It needs a `caretaker-cli` that has `run --dir`.

Ask the master session for the suggested agents to start with three: a planner
and a reviewer on the strongest model you have, an executor on Sonnet, each with
its own instructions (`skills/board-setup/suggested-agents.md`).

A project picks an agent for each phase in its form (Projects); planner and
reviewer fall back to the developer's. A phase with no agent runs on Claude
Code's default model.

**Cycles on the thread.** Each cycle the app runs leaves a card on the task's
thread: who ran it, how it ended, how long it took. The card opens the cycle in
the whole pane: what the cycle was told, what the agent said, and each tool
call with its result, live while the cycle runs. A task you open while its
cycle is running opens on that cycle. The app keeps these transcripts in
`~/.claude/caretaker-tasks/cycles/`, so they are read on the computer that ran
the cycle. A Claude Code cycle is also a session of its own: the view has the
`claude --resume` command to copy and a button that hands it to the Claude desktop app. A
Caretaker agent's cycle shows only its final answer.

**Git.** When a project's directory is in a git repository, the app works as
Caretaker does, with its own git commands (the agent never commits):

- Each task gets a worktree of its own, on its own branch
  (`caretaker/task-<id>-<title>`), made at its first cycle under
  `~/.caretaker-tasks/worktrees/`. Your working tree is not touched. The branch
  is shown in the task's header.
- After every cycle the app commits what the cycle left (`chore(auto): <title>`,
  no hooks, everything that is not ignored). The reviewer reads the branch's
  diff since the commit the task started from.
- With **Push** on in the project's form, the branch is pushed to `origin`
  after every commit, with git as it is set up on your computer: `git push`
  from a terminal there must already work without asking for a password (an
  SSH key, or a credential helper), because the app cannot answer a prompt. A task is not `done`
  until its branch is pushed: a push that fails then blocks the task and keeps
  its worktree.
- **Bootstrap commands** run once in a new worktree, before the first cycle
  (`pnpm install`, say). Each line is a shell of its own in the same directory,
  so chain dependent steps with `&&`. The first failure blocks the task; they
  run again when you unblock it.
- **Teardown commands** run before a worktree is removed, to release what
  bootstrap set up (a database, say). Every line runs, a failure never stops
  the removal and is noted on the thread, and they may run after a bootstrap
  that failed half way: make them safe to repeat.
- When the task is `done` the worktree is removed and the branch stays, for
  you to merge. **Discard worktree** in a waiting task's header does the same
  by hand: commit, push if the project pushes, teardown, remove; the next
  cycle makes a new worktree from the branch.

A project outside a git repository works in its directory, as before. The app
does not clone or pull a repository for you.

### Docker

Give a project a **Docker image** (its form, under Git) and each of its tasks
gets a container of its own, `caretaker-tasks-<task id>`, that mounts the
task's worktree at the same path and runs as your user. The app starts it
before the first cycle and removes it with the worktree. What runs inside:

- the bootstrap and teardown commands;
- the shell commands of a Caretaker agent that can write (developer, and
  reviewer), through `caretaker-cli run --docker-container` (caretaker-cli
  0.44 or later);
- the shell commands of a Claude Code developer: a hook rewrites each one
  into the container, and a hook that cannot run refuses the command rather
  than let it run on this computer. In such a project the developer does not
  use the project's permission mode: any command is allowed, because it is
  contained, and reading and editing files is allowed inside the task's
  directory only. The hook needs `node` on this computer.

What stays on this computer: the agent's reading and editing of the worktree's
files, and the app's own git (worktree, commit, push). The container is a shell
to run in, not a place the agent lives in. Put the tools your commands need in
the image; `git` inside the container is optional.

The image is an image name (`node:22-slim`) or, as in Caretaker, the path of a
Dockerfile: a value that starts with `./` or `/` (a relative one is the
project directory's). The Dockerfile is built into an image of the project,
`caretaker-tasks-project-<slug>:latest`, with its own folder as build context,
each time a task's container is made; Docker's cache makes that quick when
nothing changed.

**Specs while planning (SDD).** A project can let its planner write Markdown
files as well as read: specs and design notes, where the project keeps them
(say so in the planner agent's instructions). Nothing else can be written and
no command can be run. The files land on the task's branch with the cycle's
commit. Off unless you tick it in the project form. A Caretaker planner needs a
caretaker-cli that has `run --sdd`.

Limits, today:

- A Caretaker agent on an ACP provider is refused by caretaker-cli.
- A Claude Code reviewer stays on this computer: it can only read files and
  run `git status`, `diff`, `log` and `show`.
- Only tasks in a worktree, so only projects in a git repository.
- A container that cannot be started again when its worktree goes (it was
  removed by hand, say) has its teardown skipped, with a note, never run on
  this computer instead.

**Several cycles at once.** The app runs up to **Cycles at once** cycles
together (under the task list; 2 unless you change it, 6 at most). Never two on
the same task, and never two in the same directory: tasks of a git project run
side by side, each in its own worktree (a task's first cycle waits for a
sibling that is still making its worktree), while a project outside git runs
one cycle at a time. Run on a task tells you why when it cannot start now. The
tray menu lists every running cycle, each with its own Stop, and the task list
marks the tasks whose cycle is running.

With **Auto-run** on (the switch at the bottom of the task list, or in the tray
menu), the app does not wait for Run: whenever it has a free slot it takes the
runnable task that has waited longest, among those that can start. A cycle that fails, runs out of time or leaves no
note blocks its task, so nothing is retried in a loop; a cycle you stop by hand
leaves its task alone until you press Run on it.

**A project worked on by a Claude Project.** Tick *Worked on by a Claude
Project* in the project's form (stored as `executor: "claude-project"`) when a
Claude Project's coordinator and threads do the work and write the tasks on
this board themselves. The app then starts nothing for that project's tasks:
no Run, no Auto-run, no chained cycle, and no worktree, branch, container or
bootstrap, since the project's threads work in clones of their own. The board
still shows and edits everything. In place of Run a task offers **Copy brief
for the project**: what a cycle of the task's role would be told, to paste into
a thread of the Claude Project. The directory may be left empty.

The Claude Project's side is the `project-coordinator` skill. The coordinator
runs in the cloud, where the plugins installed on your computer do not exist:
first, in a session on your computer, ask Claude to set up caretaker-tasks for
a Claude Project (the `project-setup` skill). It builds a small plugin,
`caretaker-tasks-coordinator`, holding only that skill and the suggested role
prompts, from the installed plugin, and saves it to your claude.ai account
after asking you. Do it again after each update of the plugin. Then ask the
project's coordinator to use it on the board: once, it marks the board project,
records the repository its cloud threads clone (`repository`), takes each
role's prompt from the project's agents (or the three suggested agents), and
writes the project's brief: the board, the repository, the phases, the role
prompts and the rules a cycle thread follows. Then, whenever it is woken (by
you, or by a scheduled task of the project), it runs each cycle as a thread
told its role ("You have the role of reviewer"), applies the app's phase rules
(plan, develop, review, the third request for changes blocks, at most 12
cycles in a row) and records each status change as a `system` message. A
thread writes its own `plan`, `handoff` or `review` message and the checklist,
works on the branch `caretaker/task-<id>`, pushes it every cycle and opens a
draft pull request; merging it is yours. The phases there are instructions,
not the app's state machine; nothing wakes the coordinator when you activate a
task on the board; and whether a coordinator loads a skill from this
marketplace has not been checked (if not, point it at the skill's `SKILL.md`
on GitHub).

Settings and limits:

- Planning and review can each be turned off in the project's form, where you
  also pick the three agents.
- A Caretaker agent's planner can only read and search. Its developer and
  reviewer cycles run with the tools that agent has in Caretaker: the
  permission mode below does not apply to them, and the reviewer is told not to
  change anything but is not prevented.
- A Caretaker agent's cycle shows no progress while it runs: its result
  arrives at the end.
- Cycles work in the project's directory itself, so the reviewer sees its
  uncommitted changes.
- A cycle lives only while the app is running: closing its window only hides
  it (observed on Linux with the tray icon present), and Exit in the tray menu
  quits it.
- By default the developer runs with the `acceptEdits` permission mode, which
  lets the agent edit files but not run shell commands. `auto` lets it run
  commands too, each action checked first by Claude Code's own classifier
  (where that mode is available); `bypassPermissions` checks nothing. Change
  it and the time
  budget in the project's form (Projects, or Edit next to the project's name
  in the task list).
- Seen working on Linux. macOS takes the same path and has not been tried.
  Windows is written (programs are started with their arguments, never
  through a Unix shell; bootstrap and teardown lines run in `cmd.exe`) and has
  not been run by anyone yet.

Task statuses are `draft`, `planning`, `active`, `reviewing`, `paused`, `blocked`
and `done`. The master
never marks a task `done` just because the checklist is full: only a cycle or
you can complete it. You can also post a message to a task; it reaches the agent
at its next cycle. Pausing, blocking, unblocking, completing and deleting are
recorded as `system` messages on the task.

## Remote orchestration

A planner elsewhere can use the board as it would use a Caretaker instance:
create tasks, read them and their threads, send messages, pause, archive. The
installed app registers with the planner and asks it for work (Caretaker's
[orchestration protocol](https://hyperwindmill.github.io/caretaker-cli/guide/integrations/orchestration-protocol),
version 1); the planner never calls this computer. Set it up in the **Remote**
section of the installed app: the planner's address (https, or http on this
computer only), its token, how often to ask, and what the planner may do.

- **Approve** (the default): reads are answered at once; every change waits in
  the Remote section, with its content, until you approve or reject it.
- **Auto**: everything is applied as it arrives.

The settings and the token stay in a file on this computer
(`~/.claude/caretaker-tasks/orchestrator.json`, readable by you only), never in
the board's shared data: each installed app is an instance of its own to the
planner. Requests go out through `curl`, which must be installed; the token is
passed on its input, never on its command line.

The routes are Caretaker's project and task routes. What this board does not
have answers `400` with the reason: an agent, a phase gate or a time budget set
on a single task (they are the project's here), a project with a repository URL
(clone it yourself and pass the folder).
Deleting a task whose worktree cannot be removed keeps the task. A task created
by the planner is picked up by Auto-run like any other.

## On the board

The board page is not read-only. Its buttons change the task document itself,
and the master session reads the task again before every cycle, so nothing has
to be told to it.

**Task buttons.** The open task's header shows the buttons that fit its status:

- **Activate** on a `draft` or `paused` task sets `status` to `active`.
- **Pause** on an `active` task sets `status` to `paused`. If the installed app
  is running a cycle on that task, Pause also stops it.
- **Unblock** on a `blocked` task sets `status` to `active` and clears
  `blockedReason`.
- **Discard worktree**, in the installed app, on a task that has a worktree and
  no running cycle: see Git above.
- **Archive** sets `archived` to `true`; on an archived task **Unarchive** sets
  it back to `false`. An archived task gets no status button, whatever its
  status, and a `done` task has none either.

Each button also sets `updatedAt` and adds a `system` message such as
"Paused by the owner from the board." If the write fails, the header says so
and the buttons come back. Run cycle and Stop cycle appear only in the
installed app (see above).

**Show archived.** Archived tasks are hidden from the task list. When at least
one exists, a *Show archived (N)* toggle at the bottom of the list shows them,
dimmed in the list and marked `· archived` next to the status in the open
task's header; *Hide archived* hides them again. If the open task is hidden
that way, the board opens the most recently updated task still listed.

**Messages.** The box under the thread ("Message for the next cycle…") posts
your text to the open task as a `chat` message. A cycle reads the task's
messages when it starts, so the agent sees yours at the next cycle, as an
instruction; a cycle already running does not.

**Markdown.** Objectives, handoff notes and your messages are rendered as
Markdown (GitHub flavour, line breaks kept). The HTML is sanitized: links work
only for `https://` addresses, images are not shown, and task-list checkboxes
cannot be ticked. If the Markdown libraries cannot be loaded, the text is shown
as written. `system` messages are plain notices.

## Notes

- Everything durable lives on the board's database, so the master reads the
  board again after a restart or a compaction.
- Never run two cycles in the same project directory at once.
- Do not put secrets on the board: its database is stored on claude.ai.
- Sharing the board is up to you, from the artifact's page.

## Development

The board is the folder `skills/board-setup/board/`, published as it sits:
there is no build step. `index.html` holds the markup and loads the rest by
relative path.

| File | What it holds |
| --- | --- |
| `index.html` | Markup, the desktop manifest tag, the Markdown libraries |
| `board.css` | All the styles |
| `rules.js` | The rules, with no DOM or platform dependency: roles, agents, prompt, command line, phase outcomes, the end of a cycle, a Caretaker agent's answer, a cycle's transcript, a task's branch and worktree, the git step's outcome, queue order, model list |
| `state.js` | Shared state (`state` from the store, `app` for the run) and DOM helpers |
| `data.js` | The database: subscriptions and writes. No other module touches it |
| `markdown.js` | Sanitized Markdown blocks |
| `render.js` | Section navigation, the list of each section, open task, buttons, thread, the cycle view, composer |
| `project-form.js` | The project form and its agent selectors |
| `agents.js` | The agent form, the model list, finding Caretaker and its agents |
| `cycle.js` | Launching, watching, stopping and saving a cycle, keeping its transcript, the git step after it, discarding a worktree |
| `git.js` | The git and shell commands of a task's worktree: create, bootstrap, commit, push, teardown, remove |
| `docker.js` | A task's container: start, run a line in it, start again, remove |
| `platform.js` | The only module that knows the system: starting a program with its arguments, running an owner's shell line, finding a program, opening a link |
| `queue.js` | Auto-run: the next task when the app is free |
| `orchestration-rules.js` | Remote orchestration, with no DOM or platform dependency: the protocol client, the ledger of messages, the pace of the polls, and Caretaker's routes over the board's documents |
| `orchestration.js` | Its world: the settings and ledger files, one `curl` per request, the Remote section |
| `openapi.js` | Caretaker's API description, copied by a test of `packages/cli` (`UPDATE_PLUGIN_OPENAPI=1`); never edited by hand |
| `desktop.js` | Permissions, tray, icon, notifications |
| `main.js` | Start-up and what happens on each change in the store |
| `version.js` | Caretaker's version, which is the plugin's too; written at release, shown at the bottom left |

The scripts are ES modules, so Node imports `rules.js` unchanged:

```bash
node --test plugin/claude-code/test/rules.test.mjs
```

The tests cover the rules only. The page itself, and the installed app, are
checked by hand: a new rule goes in `rules.js` with a test, and anything that
needs the DOM, the database or the desktop API stays out of it. `ROADMAP.md`
says where each planned phase plugs into these files.

License: FSL-1.1-MIT, see the `LICENSE` file at the repository root.
