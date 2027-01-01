# Coordinate tasks from a chat

A conversation in a project can work in two ways. In the usual one the agent does the work itself. In **Coordinate tasks** it stays a person to talk to: it reads the project, answers, and hands every change to [autonomous tasks](./projects-and-tasks), which go on while you keep writing. It is in the web and desktop app.

## Starting one

Press **New**, choose a folder that is a project, and pick **Coordinate tasks** in the menu beside the agent. The choice is made with the first message and stays with that conversation; the title bar shows it. In a folder that is not a project the menu is not there. Any agent can coordinate: nothing has to be set on it.

## What it does

Write what you want done. The agent looks at the code, then starts a task for each separate piece of work and tells you in a line. It does not ask before starting; it asks when your request can be read in two ways.

- **Each task has a card in the chat**, with its state: how many steps are done, whether it is blocked and why, whether it has finished. A click opens the task's page, with everything the agents did.
- **What you write next goes to the right task.** "Use a semicolon as separator" reaches the task it is about, also one that has finished, which starts again. Caretaker copies your messages into the task word for word, apart from the agent's own note, so whoever works on it can tell your words from its.
- **It reads the results for you**: the thread of a task and the changes on its branch. You can also have it stop a task.

A finished task leaves its work on its own branch, and [you merge it](./projects-and-tasks#git-worktrees). Until then a new task does not see that work.

## When a task ends or stops

You can close the page. When a task of the conversation finishes, is blocked, or is paused by caretaker because it makes no progress, the chat goes on by itself: a line says what happened, the agent reads the task and tells you what changed. If a task is blocked on a question you already answered in the chat, the agent passes the answer on; otherwise it asks you. What happens in a few seconds comes in one turn, and while the agent is working it waits.

The chat does not speak for a plan that is ready, the end of a cycle or a review that asks for changes: you see those on the card. Nor for a task you stop yourself.

The [notification](../introduction/conversations#notifications) is the conversation's. The tasks it started have none of their own, and when they finish they leave the [list](../introduction/conversations#tasks-in-the-list).

The agent can also set a time to come back to something: see [wake-ups](../introduction/conversations#wake-ups). In this mode it always can.

## What it cannot do

In this mode the agent cannot change files nor run commands, and neither can the agents it calls. It works only on the tasks of the conversation's project, and it cannot delete them. MCP tools stay as you set them on the agent.

With a [Claude Code or ACP agent](../providers/acp) the same limits are asked of the agent itself: it is put in a session mode where it asks before acting, and writing or running commands is refused. An ACP agent without such a mode may still do what it does not ask about.

## Limits

- **Two cycles at a time**, among the tasks started by chats; the others wait their turn. Change it in **Settings → General → Tasks started by chats: how many at once**. Tasks you start yourself are not counted.
- **Ten turns of its own in a row.** After that the agent stops and says so above the message box, until you write something. Nothing is lost: what happened meanwhile reaches it then.
- **In a project that is not a git repository**, one task at a time, whoever started it, because they all work in the same folder.

Those tasks follow the project's settings like any other: roles, planning, review, time per cycle. For a small change the agent can skip the planning.

With the [supervisor in autonomous tasks](../introduction/supervisor#in-autonomous-tasks), only your own messages count as your permission: the title and objective were written by the agent.
