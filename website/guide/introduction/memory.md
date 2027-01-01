# Memory

With memory on, caretaker reads your conversations in the background and keeps what is worth remembering: decisions, preferences, facts about a project. Later chats get the memories that fit what you are asking, without you repeating yourself. It is off until you turn it on.

## Turning it on

In **Settings → Memory**, in the web or desktop app, tick **Enable memory** and choose the **memory agent**: the one whose provider, model and instructions do the reading. Any provider works. A small agent made for this, with a short system prompt and no plugins, keeps the cost low.

Two numbers are optional:

- **Sweep interval**: how often caretaker looks for something new, every 5 minutes unless you change it.
- **Min new messages per session**: how much a conversation must have grown to be read again, 4 messages unless you change it.

## What it keeps

At each sweep the memory agent reads the new messages of your conversations, whatever surface they come from, and writes short memories, each with a title, some keywords and an importance. It makes at most ten model calls per sweep; the rest waits for the next one. Its calls are separate conversations with no tools, and do not appear among your chats.

A memory belongs either to a [project](../autonomous/projects-and-tasks), when the conversation took place in the project's folder, or to every place. The memories of one project are never shown in another. Of an autonomous task only the notes each cycle leaves behind are read, not the whole work.

## How it comes back

At every message caretaker compares your words with the titles and keywords of the memories, and adds the titles of the closest ones, at most five, to the agent's prompt. The agent opens the ones it needs with the `memory_read` tool. This works on every surface.

An [ACP](../providers/acp) agent gets `memory_read` when a conversation is opened, so turn memory on before you start the chat. It needs an agent that accepts MCP servers over HTTP. Claude Code agents see the titles, but in an ordinary chat they cannot open the memories.

## Limits

- The reading happens only while the web server or the desktop app is up, like the rest of the [scheduler](../autonomous/services).
- The comparison is on words, not on meaning: a memory written in one language is not found by a question in another.
- There is no screen yet to read, correct or delete memories. They are in caretaker's database, under `~/.caretaker/store/`.
