# Terminal

In the web and desktop app you can open terminals beside a conversation: shells of your own, in the folder where the agent works, which the agent can read when you ask it about something in them.

![A terminal beside the chat](/screenshots/terminal.png)

## Opening one

The **+** after the last tab of the [panel on the right](./conversations#the-panel-on-the-right) lists the tools you can open there; **Terminal** is the first. It is available from the first message of a conversation on, because until then the conversation has no folder. Each conversation has its own terminals, as many as you want.

A terminal starts your usual shell (PowerShell on Windows):

- in the folder of the conversation, or in its [worktree](./conversations#in-a-worktree) when it has one;
- inside the conversation's container, when the agent's [chats run in Docker](../autonomous/docker#chats-in-docker). The container stays on while a terminal is open.

It belongs to caretaker, not to the page: close the page, reload it or open the conversation from another device and the terminal is there, with what it was doing. Two windows can show the same one; it takes the size of the last one you used.

It ends when you close its tab, which asks first if a program is running, when the conversation is archived or deleted, when its worktree is closed, and when caretaker stops. A conversation with an open terminal is left alone by the [automatic archive](./conversations#archive-and-old-conversations). The last 5,000 lines are kept, in memory only: nothing is written to disk.

## Using it

- Select some text and press **Quote in the message** to put it in the message box.
- A web address opens in a new tab when you click it.
- To copy and paste, press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd> and <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>V</kbd>; on a Mac <kbd>⌘C</kbd> and <kbd>⌘V</kbd>; on Windows <kbd>Ctrl</kbd>+<kbd>C</kbd> also copies when some text is selected, and <kbd>Ctrl</kbd>+<kbd>V</kbd> pastes.
- On a phone, a row of keys has what its keyboard lacks: Esc, Tab, Ctrl and the arrows. Press **Ctrl**, then a letter. Drag to scroll.

Programs that take the whole screen work too, Claude Code and other terminal agents included.

## What the agent can do

An agent with the terminal tools can list the terminals of its own conversation and read them, only when it needs to: the last lines, a part further up, or the lines that contain something. So "why does the build in the terminal fail?" is enough, with nothing to copy. It cannot type in them, open them or close them; its own commands still go through its `bash` tool.

::: warning What is on the screen can reach the model
A key or a password shown in a terminal is part of what the agent reads, and goes to the provider of its model. Close the terminal, or turn the tools off, before you show something that must stay with you.
:::

In the agent's settings:

- **OpenAI-compatible, OpenAI and Grok, and Anthropic API providers**: the entry `mcp__terminal__*` of the tool picker. It is on for new agents. For the agents you already have, turn it on yourself.
- **ACP agents and Claude Code**: the **Terminal** setting, off until you turn it on. A change applies from the next conversation.

With **Ask**, each reading waits for your confirmation.

## Who can use it

Whoever can open caretaker's page can type in a terminal, as they can already have an agent run commands: keep the address on your own network, as explained in [Getting started](./getting-started#run-the-web-app-in-docker). The [API port](../integrations/api) does not give access to terminals.

The terminal app and the VSCode sidebar do not have it: there you already have a terminal. Where the system cannot run it, **Terminal** in the menu is greyed out and says why.
