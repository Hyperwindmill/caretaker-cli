# Coordinate tasks from a chat

A conversation in a project can work in two ways. In the usual one the agent does the work itself. In **Coordinate tasks** it stays a person to talk to: it reads the project, answers, and hands the changes to [autonomous tasks](./projects-and-tasks), which go on while you keep writing. It is in the web and desktop app.

## Starting one

Press **New**, choose a folder that is a project, and pick **Coordinate tasks** in the menu beside the agent. In a folder that is not a project the menu is not there. Any agent can coordinate: nothing has to be set on it.

## Turning it on and off

The same choice is in the [panel on the right](../introduction/conversations#the-panel-on-the-right), under **How the agent works**, so you can change your mind at any time. For a single thing on the spot there is no need to: [ask for it](#what-it-can-do-itself). An ordinary conversation in a project can start to coordinate in the same way. The choice is saved with the conversation.

- **It holds from the next turn.** If the agent is working when you change it, it ends that turn as it began; what you write meanwhile waits for the next one.
- **With it off, the tasks already started go on.** Their cards stay live, and the chat still [goes on by itself](#when-a-task-ends-or-stops) when one ends or stops. The agent starts a new task only if you ask for one.
- **What the agent changes here is in the project folder, not in a branch.** Commit it if a task needs it, or before you merge a task's work: uncommitted changes stop the merge.
- **With an [ACP agent](../providers/acp)**, turning it on for the first time opens the agent's session again. An agent that cannot resume one gets the conversation as text, and no longer has what it kept for itself.

## What it does

Write what you want done. The agent looks at the code, then starts a task for each separate piece of work and tells you in a line. It does not ask before starting; it asks when your request can be read in two ways.

- **Each task has a card in the chat**, with its state: how many steps are done, whether it is blocked and why, whether it has finished. A click opens the task's page, with everything the agents did, and **Open chat** there brings you back.
- **What you write next goes to the right task.** "Use a semicolon as separator" reaches the task it is about, also one that has finished, which starts again. Caretaker copies your messages into the task word for word, apart from the agent's own note, so whoever works on it can tell your words from its.
- **It reads the results for you**: the thread of a task and the changes on its branch. You can also have it stop a task.

## Merging the work

In a git project a finished task leaves its work on [its own branch](./projects-and-tasks#git-worktrees), and a new task does not see it until it is merged. When the agent has read the result it proposes the merge: the card gets a **Merge into…** button, with the branch your project folder is on and how many commits and files it is about. The decision is yours, each time: the agent is told not to merge with commands of its own. Afterwards the chat goes on by itself, so that it can start what was waiting for that work.

- The merge happens in the project folder, as a merge commit, with the repository's own hooks. If anything goes wrong everything stays as it was, and the card says why.
- **Uncommitted changes** in the project folder stop it: commit them or set them aside, then press the button again.
- **Conflicts** are found before the proposal. The agent then asks the task to solve them on its branch, and proposes again.
- **Nothing is pushed** from your own folder. When the project has only a repository address and caretaker keeps the clone, the merge is pushed to the remote, as the card says; if the remote refuses, for example because the branch is protected, the merge is undone.

You can still merge by hand: the card then says that the work is already there.

### With a pull or merge request

When the project's remote is on GitHub or GitLab, the card has a second button, **Open a pull request…** (or **merge request**). It shows the title and description the agent wrote; change them as you like, then confirm. Only then is the branch pushed and the request opened, and the card links to it and shows its checks. The chat goes on by itself when they fail, when the request has conflicts or new comments, and when it is merged or closed on the site. The agent can send the task what came back, and the task works on it in the same branch; what calls for a choice, it asks you. What you need for it, and how to do the same without a chat, is in [Pull and merge requests](./projects-and-tasks#pull-and-merge-requests).

## When a task ends or stops

You can close the page. When a task of the conversation finishes, is blocked, or is paused by caretaker because it makes no progress, the chat goes on by itself: a line says what happened, the agent reads the task and tells you what changed. If a task is blocked on a question you already answered in the chat, the agent passes the answer on; otherwise it asks you. What happens in a few seconds comes in one turn, and while the agent is working it waits.

The chat does not speak for a plan that is ready, the end of a cycle or a review that asks for changes: you see those on the card. Nor for a task you stop yourself.

The [notification](../introduction/conversations#notifications) is the conversation's. The tasks it started have none of their own, and when they finish they leave the [list](../introduction/conversations#tasks-in-the-list).

The agent can also set a time to come back to something: see [wake-ups](../introduction/conversations#wake-ups). In this mode it always can.

## What it can do itself

Everything it can do in any other conversation. Its tools, its confirmations and the [supervisor](../introduction/supervisor) are those you set on the agent; what changes is that it is told to leave the changes to the project to tasks.

- **Its own folder is its own.** An agent that keeps a memory or other notes there goes on writing them, with no task.
- **If you ask it to do something in the project itself, it does.** The change is in the project folder, not in a branch: commit it if a task needs it, or before you merge a task's work, because uncommitted changes stop the merge. In a project that is not a git repository it waits until no task is running.
- **This is an instruction, not a lock.** To be asked before it writes or runs a command, set those tools to **Ask** on the agent, as you would for any conversation.

It works on the tasks of this conversation's project only, so it does not have `set_workspace`, nor `task_create`, whose tasks would not be tied to the chat.

With an ACP agent, reading never asks for a confirmation in this mode, and neither do simple shell commands that only read, such as `ls`, `grep` or `cat` (not on Windows). Everything else the agent asks about goes to you, or to the supervisor when it is on. The tools this mode is made of (starting a task, writing to it, proposing a merge) never ask.

## Limits

- **Two cycles at a time**, among the tasks started by chats; the others wait their turn. Change it in **Settings → General → Tasks started by chats: how many at once**. Tasks you start yourself are not counted.
- **Ten turns of its own in a row.** After that the agent stops and says so above the message box, until you write something. Nothing is lost: what happened meanwhile reaches it then.
- **In a project that is not a git repository**, one task at a time, whoever started it, because they all work in the same folder.

Those tasks follow the project's settings like any other: roles, planning, review, time per cycle. For a small change the agent can skip the planning.

With the [supervisor in autonomous tasks](../introduction/supervisor#in-autonomous-tasks), only your own messages count as your permission: the title and objective were written by the agent.
