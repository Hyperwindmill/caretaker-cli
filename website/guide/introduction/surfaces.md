# Surfaces

Every surface drives the same harness against the same `~/.caretaker/` folder: the same agents, providers, plugins, MCP servers and conversations. What differs is what each one can host.

| Surface | How to start it | Notes |
|---|---|---|
| **Web app** | `caretaker web` | The full feature set. It is the only surface that runs the scheduler, autonomous tasks, services, voice, [canvases](./canvas) and the API listener. |
| **Desktop app** | the installer from a GitHub Release | The web app in its own window, with a tray icon and a single-instance lock. It runs the full web server, so everything the web app does works here too. |
| **TUI** | `caretaker` | Ink terminal app: providers, agents, plugins, MCP servers and chat. No scheduler. |
| **VSCode sidebar** | the `.vsix` from a GitHub Release | Chat and full configuration inside the editor, with the same state. No scheduler, no voice. |
| **Zed, JetBrains IDEs and other ACP editors** | `caretaker acp`, started by the editor | Chat with your agents in the editor's own agent panel. See [Use from Zed](../integrations/zed) and [from JetBrains IDEs](../integrations/jetbrains). No scheduler. |
| **Headless** | `caretaker run "…" --agent <name>` | One-shot runs for scripts and CI; `--output json` gives a structured result. `--dir <path>` runs in that directory instead of the agent's own, and `-` as the prompt reads it from standard input. With nobody at the keyboard: `--read-only` lets the agent read and search but not write or run commands (this holds for the sub-agents it dispatches too; add `--sdd` and it may still write Markdown files, nothing else), `--unattended` lets agents on an external runner (Claude Code, ACP) approve their own tool calls. `--docker-container <name>` runs the agent's shell commands inside a container you keep running, which must mount the working directory at the same path (see [Docker isolation](../autonomous/docker#outside-a-task)); not available for ACP agents. |

## Finding a conversation

In the web and desktop app the sidebar lists the conversations of all your agents, grouped by the folder they work in, the last used on top. A folder registered as a [project](../autonomous/projects-and-tasks), or inside one, has the project's name; any other shows its own name, and its full path when you point at it. Conversations without a folder are under **No folder**.

Inside a folder they are grouped by the date of their last message: Today, Yesterday, Previous 7 days, Previous 30 days, Older. Click the title of a folder or of a date to close or open it; a date closes in every folder at once, and the choice is remembered.

The box at the top searches as you type, in the titles of the conversations and in the names of projects and folders: a project that matches shows all its conversations. Type a slash to search in the folders' paths (`code/shop`). Under those, **In the messages** lists the conversations where all the words are in one message, yours or the agent's, with the text around them; opening one goes to that message. What the tools returned is not searched. The menu under the box shows only the conversations of one agent, and the two work together.

The button beside the menu holds the options of the list, which are remembered:

- **Group by project**: off, the list is by date only and each conversation shows its project or folder under the title.
- **Order of the projects**: the last used on top, or alphabetical.

The name of a folder that no longer exists is struck through. Its conversations can still be read, but not continued.

## Starting a conversation

**New** opens an empty conversation, and **+** beside a folder opens one there. Above the message box choose where it works and with which agent: a project, a folder used before or any other one. The first message settles both, and the title bar shows them from then on. To work elsewhere, start another conversation. A native agent with the `set_workspace` tool can also move the one you are in to another project.

The button with a small **+** on a plain folder registers it as a project: it opens the form with name and folder filled in.

To keep a conversation at hand, point at it and click the pin: it moves to a **Pinned** group at the top, whatever its date, until you unpin it.

## Thinking blocks

Some models show long reasoning. Click a thinking block's title to close or open it: the blocks that appear from then on start the way you left that one, in every conversation and after a restart. The blocks already on screen do not move.

## While the agent writes a tool call

A model can take a long time to write a tool call: a command that contains a whole file, for example. In the web app, the desktop app and VSCode the call shows up as soon as the model starts it, with its size and its last lines while they arrive. If it goes on for too long, or the lines repeat, press **Stop**: a call that is not finished never runs. ACP and Claude Code agents show the call only when they announce it.

## Writing while the agent works

In every chat you can send more messages without waiting for the agent to finish. They wait in a queue above the message box, and each one can be removed with its × until it is sent (in the TUI, ↑ on an empty line takes the last one back into the box).

All the queued messages go out together, as one message, at the agent's next step: after the tool calls it is making, or right after its answer if there are none. This depends on the provider:

| Provider | When the queue is sent |
|---|---|
| OpenAI-compatible, OpenAI and Grok, Anthropic API | At the next step of the run. |
| ACP | At the next step, with agents that accept messages mid-turn (Claude Agent and Codex do). With the others, as soon as the turn ends. |
| Claude Code (deprecated) | As soon as the turn ends. |

A message that is a `/command` of an ACP or Claude Code agent always waits for the end of the turn and goes alone. If you press **Stop**, or the turn fails, the queued messages go back into the message box, unsent. If you move to another conversation, the messages are still sent to the one you left.

## Leaving a conversation while the agent works

In the web and desktop app the agent goes on working when you open another conversation, close or reload the page, or lose the connection. Open the conversation again and you find what it did meanwhile, then the rest live, with the messages still in the queue. If the agent needs a confirmation, it waits until you answer.

The list shows how the other conversations are doing:

| Mark | Meaning |
|---|---|
| Spinner | The agent is working. |
| Orange **!** | It waits for your confirmation. |
| Blue dot, title in bold | It has finished and you have not read it yet. |
| Red dot, title in bold | It stopped with an error you have not seen yet. |

A closed folder or date shows the most pressing mark among its conversations. The number on **Chat** in the navigation, also in the title of the page, counts what wants you: everything but the spinners. A conversation becomes read when you have it in front of you, with the window active; the marks are the same in every window and survive a restart.

### Tasks in the list

Each project also shows its open [tasks](../autonomous/projects-and-tasks), above its conversations: blocked, running, drafts and paused. A click opens the task's own page, where a draft can be started. A draft that an agent creates from a conversation appears at once.

The marks are the same: a spinner while the task runs, **!** when it is blocked. A finished task stays, with the blue dot, until you open it. Blocked and finished ones count in the number on **Chat**. The search finds tasks by title and project, and the agent filter keeps those that agent carries on. With grouping by project off, the tasks of all projects are in one group on top.

### Notifications

To be told while you do something else, turn on **Settings → General → Notify me about conversations and tasks**. A system notification comes when an agent finishes, stops with an error or waits for your confirmation, unless you are looking at that conversation; a click opens it. The same happens when a [task](../autonomous/projects-and-tasks) finishes or is blocked, with the reason: a click opens its page. Caretaker must be open, but it can be minimized, or in the tray for the desktop app. Browsers ask for your permission first, and allow notifications only over HTTPS or on `localhost`: from a plain `http://` address on your network there is only the number in the page title.

Two windows can have the same conversation open: both follow it live, and a message sent from either joins the same run.

What stops the agent is **Stop**, an error, deleting the conversation, or closing caretaker itself. In the desktop app, closing the window leaves caretaker running in the tray. In the TUI and VSCode a run still belongs to its window.

::: tip Scheduled work needs a web server
The scheduler, autonomous tasks, email triage and Telegram only run while a web server process is up: `caretaker web` or the desktop app. The TUI and the VSCode sidebar never start it.
:::

The web server binds `127.0.0.1` and has no authentication. To expose it, put an authenticating reverse proxy in front (it should pass on the `Host` header, see [`--allowed-host`](../reference/cli#web)). To let other programs in, use the separate, token-protected [API port](../integrations/api).
