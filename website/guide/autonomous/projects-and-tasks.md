# Projects & tasks

Beyond chat, caretaker can work on its own. You register a **project** (a folder, usually a git repository), write a **task** with an objective and a checklist, and activate it. The scheduler then advances the task one cycle at a time, in the background, until it is done, blocked or paused. Each cycle is an agent run with a time budget that reads the task's history, does a piece of work and leaves a handoff note for the next cycle.

::: tip Needs the web server
Tasks only advance while `caretaker web` or the desktop app is running. See [Surfaces](../introduction/surfaces).
:::

![A task with its checklist, plan, handoff and review](/screenshots/task.png)

## Projects

Register projects in **Settings → Projects**. A project has a working directory, a default agent and optional settings that its tasks inherit:

- **Planner** and **reviewer** agents (see roles below)
- **Planning phase**, **review at done** and **SDD mode** switches
- **Bootstrap** and **teardown commands**, a **max run seconds** budget per cycle (see [Time limit](#time-limit)), a **Docker image** (see [Docker isolation](./docker))
- a **repository URL**, to let caretaker clone and sync the repository itself (see below)

![The project form](/screenshots/project-form.png)

Teams can keep the shareable part of these settings in the repository: see [Shared project file](./project-file).

## The life of a task

| Status | Meaning |
|---|---|
| `draft` | Written, not started. |
| `planning` | The planner explores the code read-only and submits a plan. |
| `active` | The developer works through the checklist, one cycle at a time. |
| `reviewing` | An independent reviewer checks the branch before it can finish. |
| `paused` | Stopped by you; a running cycle is aborted at once. |
| `blocked` | Waiting for you, with the reason shown on the task. |
| `done` | Finished. For git projects, the branch stays for you to merge. |

Tasks can also be archived (hidden and never scheduled) or deleted for good.

The **Projects** screen lists the tasks of the project picked in its dropdown. Pick **All** to see the tasks of every project together; a new task then asks which project it belongs to. The **Project** column shows where each task lives, whatever the filter.

Open tasks are also in the [list of conversations](../introduction/conversations#tasks-in-the-list), under their project, with a mark on those that wait for you.

A task can also be started by an agent you are talking to: see [Coordinate tasks from a chat](./coordinating).

If caretaker stops while a cycle is running (shutdown, crash, killed process), the next start marks that cycle aborted, notes it on the task and releases the task, which then resumes from its last handoff.

## Time limit

A cycle that takes longer than its time limit is stopped, and the task says so in its thread. The limit is 120 seconds for the models caretaker calls itself and 900 for external agents (ACP, Claude Code). A local model on a slow computer often needs more: raise **Max run seconds per cycle** in the project.

A cycle stopped this way counts as one without progress, unless it ticked a checklist item. After five in a row the task is paused and waits for you. A review that runs out of time blocks the task.

## Three roles

Each task can use three agents, set per project and overridable per task. A role left unset falls back to the developer, so a single agent works too.

- **Planner.** New tasks start in a planning phase (on by default). The planner can read but not write or run commands, and must hand in an explicit plan with `task_submit_plan`. The plan lands in the task thread and every developer cycle sees it. With **SDD mode** (off by default) the planner may also write markdown documents (specs, plans) that follow your project's conventions.
- **Developer.** Works the checklist, leaves a handoff note at the end of each cycle, and calls `task_complete` when the objective is met.
- **Reviewer.** See the review gate below.

## Tools that ask

Nobody is there to confirm, so tools set to **Ask** run on their own in a task. To have them judged instead, turn on the [supervisor in autonomous tasks](../introduction/supervisor#in-autonomous-tasks): what it does not approve does not run.

## Git worktrees

When the project is a git repository, each task gets its own **worktree on its own branch** (`caretaker/task-<id>-<slug>`). The agent never touches your working copy: every cycle's progress is committed on the task branch, and when the task is done the worktree is removed while the branch stays. Nothing an autonomous agent does reaches your main branch unless you merge it, by hand or with the button of [a chat that coordinates](./coordinating#merging-the-work).

**Bootstrap commands** run once, right after the worktree is created and before the first cycle, for example `pnpm install`. Each line is a separate shell started in the worktree, so a `cd` on one line does not carry to the next; chain dependent steps with `&&` on one line. A failing command blocks the task with its output. A [conversation in a worktree](../introduction/conversations#in-a-worktree) of the project runs them too, and the teardown commands when it is closed.

**Teardown commands** run once, right before the worktree is removed (task done, discarded or deleted), to release what bootstrap created, such as a per-worktree database. Same rules, except that a failure never blocks: every line runs, failures are noted on the task, and the worktree goes anyway. Each line has a 5-minute timeout, and lines should be safe to run twice.

Everything the agent writes that is not covered by `.gitignore` gets committed on the task branch, so keep build and dependency caches ignored.

Projects that are not git repositories run in place, one task at a time, and finish directly, without a review.

## The review gate

With **review at done** on (the default), `task_complete` on a git task does not finish it. The task moves to `reviewing`, and on the next tick the reviewer agent inspects the branch with a fresh context. It sees the objective, the round number and your own messages on the task, which take priority over its generic checklist.

- **Pass**: the task is done, the worktree removed, the branch kept.
- **Changes requested**: the task goes back to `active` with the review in its thread, and the developer addresses it.
- After the **third** round that still asks for changes, the task is **blocked** instead of finished, so nothing reaches `done` without passing review. Each unblock grants one more developer attempt and one more review.
- A review that cannot run at all (provider error, time budget exceeded) blocks the task as well.

## Following a task

The task thread is a timeline. Each cycle (planner, developer or review) is a card. Click it to open the cycle as a chat: live while it runs, with its text, thinking and tool calls, then a closing recap. You can write in the task composer at any time. Your messages are read at the next cycle, and the reviewer treats them as binding instructions.

**Objective**, at the top of the page, shows the text of the task. When a [chat](./coordinating) started it, **Open chat** takes you back to that conversation.

## Remote-backed projects

Set a **repository URL** (`https://…`, optionally with an access token) and caretaker clones the repository itself, into the working directory or into a managed folder under `~/.caretaker/repos/`. It pulls before each new task worktree and pushes task branches back after every cycle. Before a worktree is removed, the push must succeed. At the end of a task, a failed push blocks it and keeps the worktree so you can fix the remote and unblock; a manual discard just reports the error and keeps the worktree. The token is stored encrypted and handed to git through an inline credential helper, never on the command line or in `.git/config`. The project in **Settings → Projects** has a **Clone now / Sync now** button with live progress.

## Pull and merge requests

A finished task of a project on GitHub or GitLab has a button that opens a pull request (a merge request on GitLab) for its branch: on the task's page, and on the card in [a chat that coordinates](./coordinating#merging-the-work). You see the title and description first and can change them. In a chat the agent writes them; otherwise caretaker prepares them from the title, the objective and the last note of the agent. When the repository has a template, it is added there too. Nothing is pushed or opened before you confirm, and no agent can do it for you.

A request that is already open for the branch is used as it is, and its text is left alone.

**Afterwards** caretaker reads the request about once a minute while it is open. The card and the task's page show whether the checks are running, passed or failed, and whether it conflicts with its target. When it is merged on the site, the task counts as merged. If the project is a folder of yours without a repository URL, pull there: new tasks start from what that folder has.

**When something comes back.** Failed checks, conflicts and new comments are shown with the request. **Send to the task**, on the task's page, gives them to the task, with the end of the failed logs: it starts again on the same branch, and when it is done the new commits are pushed to the request by themselves. In a chat that coordinates, its agent reads them and decides. This holds for whatever makes the task work again: while the request is open, it gets what the task commits.

Only the comments of people who can write to the repository are read, and not those of bots without that access. Agents are told that they are the words of others: for the [supervisor](../introduction/supervisor) they are not your permission.

**Which service it is.** `github.com` and `gitlab.com` are recognised by themselves, and so is your own server when `gh` or `glab` is signed in to it. Otherwise choose GitHub or GitLab in the project's settings, and give the web address if it is not the one of the remote.

**With which account.** One of these is enough:

- the project's **repository URL and token**, which is used first. The token needs to write to the repository and to its pull requests; on GitLab it needs the `api` scope. This is the way with the Docker image, which has neither `gh` nor `glab`.
- `gh` or `glab`, installed and signed in where caretaker runs, also through a variable such as `GH_TOKEN` or `GITLAB_TOKEN`.

The request goes to the branch your project folder is on, if the remote has it, otherwise to the remote's default branch. Opening a request from a fork is not supported.

## Tools agents use

Agents drive the task system through the `mcp__task__*` tools: `task_create`, `task_get_state`, `task_update_checklist_item`, `task_add_message`, `task_complete`, `task_block`, `task_yield`, `task_submit_plan` and others (see [Built-in tools](../reference/built-in-tools)). The same tools are available to other programs through `caretaker mcp` ([Use from Claude Code](../integrations/claude-code-mcp)) and the [REST API](../integrations/api).
