# Conversations

A conversation belongs to a folder and an agent. All the surfaces share them: one started in the terminal can be continued in the browser. This page is mostly about the web and desktop app, which show all of them together.

![The conversations of two folders and a project, with its tasks and the marks of what waits for you](/screenshots/chat.png)

## The list

In the web and desktop app the sidebar lists the conversations of all your agents, grouped by the folder they work in, the last used on top. A folder registered as a [project](../autonomous/projects-and-tasks), or inside one, has the project's name; any other shows its own name, and its full path when you point at it. Conversations without a folder are under **No folder**.

Inside a folder they are grouped by the date of their last message: Today, Yesterday, Previous 7 days, Previous 30 days, Older. Click the title of a folder or of a date to close or open it; a date closes in every folder at once, and the choice is remembered.

### Search

The box at the top searches as you type, in the titles of the conversations and in the names of projects and folders: a project that matches shows all its conversations. Type a slash to search in the folders' paths (`code/shop`). Under those, **In the messages** lists the conversations where all the words are in one message, yours or the agent's, with the text around them; opening one goes to that message. What the tools returned is not searched. The menu under the box shows only the conversations of one agent, and the two work together.

### Options

The button beside the menu holds the options of the list, which are remembered:

- **Group by project**: off, the list is by date only and each conversation shows its project or folder under the title.
- **Order of the projects**: the last used on top, or alphabetical.

The name of a folder that no longer exists is struck through. Its conversations can still be read, but not continued.

## Starting a conversation

**New** opens an empty conversation, and **+** beside a folder opens one there. Above the message box choose where it works and with which agent: a project, a folder used before or any other one. The first message settles both. To work elsewhere, start another conversation. A native agent with the `set_workspace` tool can also move the one you are in to another project.

In a project, a third menu chooses what the agent does there: **Work here**, or [**Coordinate tasks**](../autonomous/coordinating), where it starts autonomous tasks instead of doing the work itself.

The button with a small **+** on a plain folder registers it as a project: it opens the form with name and folder filled in.

### The panel on the right

In the web and desktop app the panel beside the chat has a first tab, **Details**, and one for each [canvas](./canvas). Details shows:

- where the conversation works: folder, branch, files not committed, and its [worktree](#in-a-worktree);
- how the agent works, in a project: on the spot or [coordinating tasks](../autonomous/coordinating);
- the container, when the agent's [chats run in Docker](../autonomous/docker#chats-in-docker);
- how full the [context](#long-conversations) is, with **Compact now**;
- the canvases whose tab you closed, the agent and its model, and what your [extensions](../extending/extensions) add.

Drag the panel's left edge to resize it: the width is one for all its tabs, and is remembered. The button at its top right hides it, and the same button at the end of the title bar shows it again. While you cannot see Details, the title bar shows how full the context is. In a narrow window the panel stays closed until you open it, and then covers the chat.

To keep a conversation at hand, point at it and click the pin: it moves to a **Pinned** group at the top, whatever its date, until you unpin it.

### In a worktree

When the folder is in a git repository, the title bar and the panel show the branch checked out there, and follow it when the agent or you change it. Above the message box of a new conversation you can choose **In a new worktree** instead: the conversation then works on a branch of its own, `caretaker/chat-…`, in a copy of the folder made from the last commit. Yours stays as it is, so several conversations can work on the same project at once. It is there for every agent, ACP ones included, in the web and desktop app.

- Files you have not committed are not in the copy; the choice says how many they are.
- In a [project](../autonomous/projects-and-tasks#git-worktrees), its bootstrap commands run before the agent starts. If one fails, the worktree is removed, the message is not sent, and sending it again tries again. With [Chats in Docker](../autonomous/docker#chats-in-docker) on, they run in the conversation's container.
- A conversation that has already begun can move too, unless its agent is a Claude Code or ACP one. Press **Move to a worktree** in the panel and confirm: it starts with your next message. There you also go back to the folder; the worktree stays as it is, and you can return to it.
- The agent can do the same when you ask for it, or by itself, with the tools `mcp__worktree__*`. They are off until you turn them on in its settings, as **Allow** or **Ask**. It cannot close the worktree.
- **Close the worktree**, in the panel, commits what is left, runs the project's teardown commands and removes the copy. The branch stays, and the conversation goes back to its folder. Archiving or deleting the conversation closes it too. If that commit fails nothing is removed.
- **Merge into** and **Open a pull request**, in the panel, bring its work to your branch, before or after you close the worktree. The first makes a merge commit in your folder, or changes nothing if there is a conflict. The second (on GitLab, a merge request) pushes the branch and opens one with the title and description you confirm; it signs in [as for a task](../autonomous/projects-and-tasks). Files not committed yet are committed first. Later the panel shows how the request is going, and sends it new commits.

## Archive and old conversations

Point at a conversation and click the box to archive it: it leaves the list and goes to **Archived**, a closed group at the bottom. There you can still open it and take it out again; the search looks there too. Writing in an archived conversation takes it out by itself. The terminal, VSCode and the editors do not list archived conversations.

To have it done for you, choose in **Settings → General → Old conversations** what happens to those without a message for a number of days: nothing (the default), archive them, or delete them for good. It acts as soon as you save, then every hour while the web or desktop app is running. It leaves alone:

- pinned conversations;
- those open in a window, or with the agent at work;
- those with an answer or an error you have not read yet;
- those waiting for a [wake-up](#wake-ups), or for a [task they started](../autonomous/coordinating) that is not over;
- those already in the archive: automatic deletion never empties it. Delete them yourself.

A conversation you take out of the archive counts its days from that moment. Deleting one also deletes its attachments and the canvases you did not save.

## Who answered

Above each answer are the agent's name and, smaller, the model that wrote it: the one set on the agent or, with an [ACP agent](../providers/acp#the-model), the one the agent says it is using. When you change model, earlier answers keep the name of theirs. Answers from before this was recorded, and those of agents that do not say their model, show the agent's name only.

## Reasoning level

When the model in use has reasoning levels, the web and desktop app and the [VSCode sidebar](./surfaces) show a **Reasoning** menu under the message box. In [Zed](../integrations/zed#how-it-works) it is one of the conversation's options. The levels are the model's own, with its own names; a model that can only switch its reasoning has **On** and **Off**. **Automatic** asks for nothing: the model does as it does on its own, and the menu shows its level when the provider says it.

| Provider | Where the levels come from |
| --- | --- |
| [ACP agents](../providers/acp#the-reasoning-level) | the agent itself |
| Anthropic, OpenRouter | the provider's list of models |
| OpenAI, Grok, Gemini | the [models.dev](https://models.dev) catalogue |
| Ollama, local or cloud | Ollama itself, else models.dev for the models of its cloud |
| Claude Code | the fixed list of the `claude` command |

Other OpenAI-compatible servers do not say which levels a model has, so there is no menu. The same goes for models that take only a number of tokens.

A choice counts from the next message and stays with that conversation; a new one starts from the [agent's default](#an-agent-s-default-level), or from Automatic if it has none. If the agent changes level by itself, the menu follows. If you move to a model without the level you chose, the conversation goes on with Automatic and says so next to the menu; the choice counts again when you go back. The same happens if the provider refuses a level: the answer comes anyway, without it, and that level is no longer offered until caretaker restarts. Changing level in the middle of a long conversation can make the next message cost more, because the provider may not reuse what it had cached.

### An agent's default level

In **Settings → Agents**, press **Fetch** next to the model: when the model has reasoning levels, **Default reasoning level** appears under it. For Claude Code, whose list is fixed, it is always there. An ACP agent is started to be asked, without using tokens.

The default counts wherever nobody chooses: new chats and those where you never touched the menu, [autonomous tasks](../autonomous/projects-and-tasks) (each role with its own agent), services, Telegram, `caretaker run`, editors, the terminal and VSCode. In a chat the menu always wins, Automatic included. If the agent later moves to a model without that level, it works on Automatic; the form says so and lets you change it.

A sub-agent uses its own default. If it has none and works with the model of the agent that called it, it takes that agent's level too. The [supervisor](./supervisor) follows the default of the agent you chose for it, and stays on Automatic when it uses the chat's own model.

## Long conversations

A model can hold only so much in its context window, and many get worse well before it is full. **Context**, in the panel on the right, shows how full it is and when the conversation will be **compacted**: by default at 40% of the model's window. In VSCode it is the bar under the message box.

Then caretaker makes the conversation shorter for the model, and the agent goes on with its work:

1. If leaving out the results of old tool calls is enough, it does only that. The agent can run them again.
2. Otherwise the agent writes a note of what was done, decided and left to do. The note takes the place of the older part, together with the files it changed and your own messages, word for word as far as they fit. The last steps stay as they are.

You lose nothing: every message stays on screen and in the search. A line in the conversation shows where it happened, and **What the agent remembers** opens the note. The agent can go back to the original too: in a compacted conversation it has a tool, `read_conversation`, that searches and reads the earlier messages and results when the note lacks a detail. It reads only that conversation, so it is not in the agent's tool list and does not ask.

To do it yourself, press **Compact now** there (in VSCode, click the bar first), or write `/compact`, when the agent has finished. In the terminal and in editors that use caretaker as their agent, such as [Zed](../integrations/zed), write `/compact`. `/compact the port numbers` asks the note to keep something in particular.

### The threshold

It is in **Settings → General → Compaction of long conversations**, and each agent can have its own in **Settings → Agents**:

- **At a percentage of the window**: caretaker must know the window of the model. Where neither the provider nor [models.dev](https://models.dev) says it, compaction is **disabled** for that agent, and the panel and the settings warn you. Only if the provider refuses a conversation because it is too long does caretaker compact it all the same.
- **At a number of tokens**: for the models whose window is not known, or when you want the same limit for all.
- **Off**.

After a compaction the next one waits for about 16,000 new tokens, even if the threshold is passed before. The note costs one request to the agent's model. If it fails, the conversation goes on as it is, and after three failures in a row caretaker stops trying in that conversation.

This holds for every agent on a provider of caretaker's own, also in the terminal, VSCode, Telegram, services and autonomous tasks. [ACP agents](../providers/acp) and Claude Code compact by themselves.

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

## Wake-ups

In the web and desktop app an agent can ask to be woken: "in 20 minutes, check whether the build is over". At that time the conversation goes on by itself, also with no page open, and a line shows the note the agent left.

Turn it on in the agent's settings: **mcp__wake__\*** among the tools or, for a Claude Code or ACP agent, **Wake-ups**. Chats that [coordinate tasks](../autonomous/coordinating) always have it.

- The pending ones are above the message box, with their time and a × to cancel them: up to 5 for each conversation, within 30 days.
- They are saved. If caretaker was closed at that time, the conversation goes on when it opens again.
- After 10 turns in a row without a message of yours the agent stops, and waits for you to write.

What caretaker tells the agent this way is not a message of yours: the [supervisor](./supervisor) never takes permission from it.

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

The marks are the same: a spinner while the task runs, **!** when it is blocked. A finished task stays, with the blue dot, until you open it, unless the [chat that started it](../autonomous/coordinating) tells you about it. Blocked and finished ones count in the number on **Chat**. The search finds tasks by title and project, and the agent filter keeps those that agent carries on. With grouping by project off, the tasks of all projects are in one group on top.

### Notifications

To be told while you do something else, turn on **Settings → General → Notify me about conversations and tasks**. A system notification comes when an agent finishes, stops with an error or waits for your confirmation, unless you are looking at that conversation; a click opens it. The same happens when a [task](../autonomous/projects-and-tasks) finishes or is blocked, with the reason: a click opens its page; of a task started by a chat, the chat tells you. Caretaker must be open, but it can be minimized, or in the tray for the desktop app; to be told with the page closed, see [below](#install-it-on-your-phone). Browsers ask for your permission first, and allow notifications only over HTTPS or on `localhost`: from a plain `http://` address on your network there is only the number in the page title.

### Install it on your phone

The web app can be installed like any other app, with its own icon, and tell you when an agent wants you even while it is closed. The phone must reach it over **HTTPS**: with [Tailscale](https://tailscale.com/kb/1312/serve), for example, `tailscale serve --bg 3000` on the computer where `caretaker web` runs gives an `https://` address that only your own devices can open (HTTPS certificates have to be enabled in your Tailscale account).

1. Open that address on the phone and install it. Android, in Chrome: menu → **Add to Home screen** → **Install**. iPhone and iPad, in Safari: **Share → Add to Home Screen**; only the app opened from there can have notifications.
2. Open it from its icon, go to **Settings → General** and turn on **Notify me about conversations and tasks**, then **On this device also when Caretaker is closed**.
3. **Send a test** tells you at once whether they arrive.

Each device is turned on by itself, a computer's browser included. A click opens the conversation or the task. Nothing comes for a conversation you have before you on any device, nor for a confirmation answered within a few seconds.

There is no Caretaker server in between: yours sends the notifications itself, through the push service of the browser's maker (Google, Apple, Mozilla or Microsoft). They are encrypted for your device, so that service does not see the title or the text. The computer where Caretaker runs must be on and able to reach the internet.

Two windows can have the same conversation open: both follow it live, and a message sent from either joins the same run.

What stops the agent is **Stop**, an error, deleting the conversation, or closing caretaker itself. In the desktop app, closing the window leaves caretaker running in the tray. In the TUI and VSCode a run still belongs to its window.
