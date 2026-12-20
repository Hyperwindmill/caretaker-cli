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

The installed board speaks caretaker's [orchestration protocol](./orchestration-protocol), so the same planner can drive a caretaker instance and a board: create tasks, read their threads, send messages, pause, archive. The board calls the planner, never the other way round, so nothing on your computer has to be reachable.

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

A board project can be worked by a Claude Project instead of the desktop app. Tick **Worked on by a Claude Project** in the project form: the app then starts nothing for that project's tasks, by Run or by Auto-run, and each task offers its brief to copy instead.

The project's coordinator and its threads run in the cloud, where the plugins installed on your computer do not exist. So the setup has one step on your computer and the rest in the Claude Project:

1. **On your computer**, in a Claude session with the plugin installed, ask Claude to set up caretaker-tasks for a Claude Project. The `project-setup` skill builds a small plugin, `caretaker-tasks-coordinator`, that holds only the coordinator's skill and the suggested role prompts, and saves it to your claude.ai account. It asks you before anything is sent.
2. **On the board**, tick **Worked on by a Claude Project** on the project, as above.
3. **In the Claude Project**, ask the coordinator to use the `project-coordinator` skill on the board. Once, it records the repository its threads clone and writes the project's brief: the board, the repository, the phases, the planner, developer and reviewer prompts, and the rules a cycle thread follows.

From then on the coordinator runs every plan, develop and review cycle as a project thread told its role, with the same phase rules as the app. Threads push the task's branch and open a draft pull request; merging is yours.

Two things to know:

- The coordinator moves only when woken, by you ("run the board") or by a scheduled task of the project. Activating a task on the board wakes nobody.
- The copy on your account does not follow the installed plugin. After each update of the plugin, repeat step 1.

## More

The plugin's [README](https://github.com/Hyperwindmill/caretaker-cli/tree/main/plugin/claude-code) has the full reference: every project setting, the data model, and what is planned next.
