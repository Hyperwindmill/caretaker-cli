# Task board for the Claude desktop app

`caretaker-tasks` is a plugin for the Claude desktop app that brings caretaker's task system to Claude itself, with no caretaker install. Projects, tasks, checklists and handoff notes live on a **board**: a private page with its own database, published from your Claude session. Installed as a desktop app, the board runs the work too: plan, develop, review, one cycle after another.

![A finished task on the board: checklist, plan, handoff and review](/screenshots/tasks-board.png)

It is the same flow as [projects and tasks](../autonomous/projects-and-tasks) in caretaker, reduced: the same statuses, the same three roles, a git worktree per task, an optional Docker container per task.

## Install

The board is an artifact, and it runs cycles once installed as an app, so its home is the Claude desktop app. This repository is a plugin marketplace; in a Code session of the desktop app:

```text
/plugin marketplace add Hyperwindmill/caretaker-cli
/plugin install caretaker-tasks@caretaker
```

Then ask Claude to **set up the task board**. It publishes the page as a private artifact and gives you the link.

## Use it

1. **Add a project** on the board's Projects screen: a slug, a name, the folder its cycles work in.
2. **Create a task**: a title, an objective that says what done looks like, ideally a checklist. Press New task under the task list and spend no tokens on it, ask Claude, or let a planner send it (below). Edit, in the task's header, changes it while no cycle runs on it.
3. **Activate it.**
4. **Run it.** Ask the session to run the task, or install the board as an app and press Run.

## As a desktop app

Choose **Install as app** in the board's menu. Once you allow it, the board keeps a tray icon and runs each cycle itself, as a headless `claude -p` in the project folder.

- **One Run carries the task on** until it stands still: planner, developer, reviewer. Anything but an explicit pass from the reviewer reopens the task; the third request for changes blocks it.
- **Auto-run** takes the next runnable task whenever a slot is free, several at once.
- **Git**: in a repository, each task works in its own worktree and branch, committed after every cycle. Your working tree is never touched.
- **Docker**: give the project an image name, or the path of a Dockerfile, and each task gets its own container for its shell.
- **Specs while planning**: a project can let its planner write Markdown files, and nothing else, as caretaker's SDD mode does.
- **Agents**: one per role, each with its model and instructions. A role can also be handed to a [caretaker agent](../introduction/core-concepts) when `caretaker-cli` is installed.

Every cycle is a card on the task's thread; opening it shows what the agent did, tool call by tool call.

## Take work from a planner

The installed board speaks caretaker's [orchestration protocol](./orchestration-protocol), so the same planner can drive a caretaker instance and a board: create tasks, read their threads, send messages, pause, archive. The board calls the planner, never the other way round, so nothing on your computer has to be reachable. Need a ready-to-use planner? Check out [Caretaker Platform](https://github.com/Hyperwindmill/caretaker-platform).

![The Remote screen: connected to a planner, with a task waiting for approval](/screenshots/tasks-board-remote.png)

Open **Remote** in the installed app and set the planner's address, its token and what the planner may do:

- **Every change waits for my approval** (default): reads are answered at once; each change waits on this screen, with its content, until you approve or reject it.
- **Read and change at once**: everything is applied as it arrives.

A task arrives as a draft unless the planner sends `startActive: true`.

::: warning What a planner can do
Without approval, a planner can create a project with bootstrap commands and start a task, which means running code on your machine.
:::

The token stays in a file on your computer (`~/.claude/caretaker-tasks/orchestrator.json`), never in the board's shared data. Requests go out through `curl`, which must be installed.

### Differences from a caretaker instance

The routes are caretaker's project and task routes. The board registers with caretaker's version plus the suffix `-tasks`, and answers `400` with the reason for what it does not have:

| Not on the board | Instead |
| --- | --- |
| An agent, a phase gate or a time budget on a single task | Set them on the project |
| A project with a repository URL | Clone it yourself and pass the folder |

To try it, run `caretaker-cli orchestrator-demo` as described in [remote orchestration](./orchestration#try-it-locally) and point the Remote screen at it.

## Work a project from a Claude Project

A board project can be worked by a Claude Project instead of the desktop app: the project's coordinator runs every cycle as a thread of the project, in the cloud or on your computer through Remote Control, and writes the result on the board as the app would. The board stays the record: you read and edit the same tasks, the same checklists and the same thread of notes, whoever does the work.

Use it when you want the work to happen without the board's window open, or when the tasks belong to a repository that the Claude Project already works on.

### On the board

Open the project on the Projects screen and tick **Worked on by a Claude Project**. From then on the installed app starts nothing for that project's tasks:

- no Run, no Auto-run and no chained cycle, whatever the queue settings;
- no worktree, branch, container or bootstrap: the project's threads work in clones of their own;
- the folder may be left empty.

Everything else still works: you create, edit, activate, pause and archive tasks as before. In place of Run each task offers **Copy brief for the project**, what a cycle of the task's role would be told, to paste into a thread by hand.

::: tip Older boards
The flag is read by the board's page. Update the board to the page shipped with the plugin before you rely on it: a board that does not know the flag, with Auto-run on, would run these tasks itself.
:::

### On your computer

The coordinator runs in the cloud, where the plugins installed on your computer do not exist: it loads the plugins saved on your claude.ai account. In a Claude session on your computer, with the plugin installed, ask Claude to set up caretaker-tasks for a Claude Project. The `project-setup` skill builds a small plugin, `caretaker-tasks-coordinator`, that holds only the coordinator's skill and the suggested role prompts, and saves it to your account. It asks you before anything is sent.

The copy on your account does not follow the installed plugin: do this again after each update of the plugin.

### In the Claude Project

Ask the project's coordinator to use the `project-coordinator` skill on the board (give it the board's link).

Once, it sets the project up:

1. **Marks the board project** with the flag, and records the https address of the repository its cloud threads clone. A project's folder is a path on your computer, which a cloud thread cannot reach.
2. **Takes a prompt per role** from the agents the board project names for planner, developer and reviewer, or else from the plugin's three suggested agents.
3. **Writes the project's brief**: the board, the repository and its default branch, the phases (planning and review on, SDD off unless the project says otherwise), the three role prompts and the rules a cycle thread follows. It goes in the project's instructions, where every thread reads it; if the coordinator cannot write them, it shows you the brief to paste in the project settings and keeps a copy in the project's memory meanwhile.

### How a cycle runs

The task's status picks the role, as in the app: `planning` the planner, `active` the developer, `reviewing` the reviewer. For each cycle the coordinator:

1. marks the task as running (so no second thread starts on it) and opens a thread titled `<task id> · <role>`, told its role in its first line ("You have the role of reviewer");
2. leaves the thread to read the task from the board itself, do its work and write its own `plan`, `handoff` or `review` message and the checklist;
3. when the thread ends, decides the next status from what it left on the board, with the app's phase rules: a plan moves the task to development, a finished developer to review, anything but an explicit pass from the reviewer reopens it, the third request for changes blocks it, and twelve cycles in a row without finishing block it too;
4. records every status it changes as a `system` message on the task, so the board shows who did what, and starts the next cycle in a new thread.

At most two cycle threads run at once. Each cycle starts with no memory of the previous one: the board is all it knows.

The developer works on the branch `caretaker/task-<id>`, pushes it at the end of every cycle and opens a draft pull request on the first push; its address appears on the task. Merging it is yours.

| Who | Writes |
| --- | --- |
| The coordinator | a task's status and block reason, which cycle is running, new tasks, `system` notes |
| A cycle thread | its one message, the checklist, the task's branch and pull request |
| You | anything, from the board or by asking the coordinator |
| The installed app | nothing on these tasks |

If you pause or change a task on the board while its thread works, the coordinator sees it when the thread ends and leaves your status alone. To stop a thread at once, ask the coordinator to pause the task.

### Waking the coordinator

The coordinator moves only when woken. Activating a task on the board wakes nobody. Two ways:

- **Ask it**: write "run the board" in the project chat.
- **A scheduled task** of the Claude Project that reads the board and, when a task is waiting, messages the coordinator. It spends usage at every run, so pick its interval accordingly.

A finished thread wakes the coordinator on its own, so one wake carries a task through all its cycles.

### Limits

- The phases are instructions to the threads, not the app's state machine: a thread is told what it may change, not prevented from changing more.
- A thread's model is the project's, not the role agent's: the brief notes each agent's model, and the coordinator switches a thread's model only where its tools allow.
- Git isolation is the branch and its pull request; there is no worktree or Docker container per task, and no bootstrap or teardown commands.

## More

The plugin's [README](https://github.com/Hyperwindmill/caretaker-cli/tree/main/plugin/claude-code) has the full reference: every project setting, the data model, and what is planned next.
