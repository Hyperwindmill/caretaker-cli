# Core concepts

## Agent identities

caretaker is built around having several agents that mean different things to you: a code agent rooted in one repository with a focused toolset, a writing agent in your notes folder with no shell, a research agent with read-only tools. Each agent has its own model, system prompt, folder, allowed tools, plugins, MCP servers and chat history. You switch between them, and they don't bleed into each other.

![Agent settings with the tool picker](/screenshots/agent-settings.png)

### The agent's folder

An agent can have a folder. It is the place for the agent's own files, such as a description of its character or its notes:

- `@<file>` references in the system prompt (`@./character.md`) are read from it, wherever the agent works.
- The file tools reach it besides the directory the agent works in, with the same Off / Allow / Ask as everywhere else. An agent on another provider ([ACP](../providers/acp) or Claude Code) is given it as an additional directory. An ACP agent that does not support one is only told the path, and decides by itself whether to go there.
- It is the working directory when no other is chosen: it is what a new chat proposes when you come from none, and where a service without a directory of its own works. A chat keeps the folder it was [started in](./conversations#starting-a-conversation), even if you give the agent another one later.

Nothing stops you from giving an agent a project as its folder. An `AGENTS.md` in the folder is loaded only when the agent works there.

In an [autonomous task](../autonomous/projects-and-tasks), and in a `run` with `--dir`, a folder that overlaps the repository is out of reach: the agent works in a worktree, and must not write in the checkout it was made from. Its `@` references are still read.

## Closed by default

A new agent can **read files and the [terminals](./terminal) you open beside the chat, and write [canvases](./canvas)**, nothing more (one made in the terminal app starts with no tools at all). You opt in to the others one by one in the tool picker, where every tool has three states:

- **Off**
- **Allow**: the agent may call it
- **Ask**: the agent may call it, but every call stops for your confirmation

The picker shows the built-in tools and, below them, one group per [MCP server](../extending/mcp), whose tools follow the same three states. A filter and the *Set visible* buttons change many tools at once.

When an agent calls an *Ask* tool, a confirmation card offers **Run once**, **Always (this chat)** or **Reject**. "Always" holds for that conversation and is not saved, so a restart restores caution. A confirmation that fails counts as a reject. In the web and desktop app a second model can answer in your place: see [Supervisor](./supervisor).

There is no implicit shell and no implicit file write. The only tool every agent always gets is `get_agent_context`, a read-only look at the agent's own token usage. Two more groups appear on their own, only when they have something to do: the skill and command tools when the agent has an active plugin, and the memory reader when [memory](./memory) is on.

## The caretaker prelude

What makes an agent a *caretaker* agent is a short system prompt placed before everything else. It asks the model to **care about the goal** (the task succeeds only when you are satisfied), **care about the environment** (never take a harmful action) and **care about the project** (leave it better than it was, and push back when the requested path would not).

The full system prompt is assembled on every turn, always in the same order:

1. the caretaker prelude
2. your agent's own system prompt
3. project context: `AGENTS.md` and its common alternatives, found by walking up from the working directory, plus `~/.caretaker/AGENTS.md` for rules that apply everywhere. `@<file>` references are resolved once.
4. a runtime-info block: the agent's name, model, provider, working directory and folder
5. relevant memories, when [memory](./memory) is on

Plugin skills are not part of it: the agent loads them on demand (see [Plugins](../extending/plugins)).

Files are capped at 100 KB each and 250 KB in total.

## A soft filesystem jail

File tools refuse paths outside the working directory and the [agent's folder](#the-agent-s-folder). A symbolic link that leads outside both is refused, and `glob` and `grep` leave out what is behind it; `delete` and `move` act on the link itself. `write` refuses to overwrite a file the agent has not read. `edit` and `multiedit` need an exact match of the text they replace. `delete` removes one file or one empty directory, never a tree. `move` never overwrites an existing destination.

None of this is a security boundary against an attacker. It stops the ordinary accidents that happen every day. The repository's `SECURITY.md` describes the actual security model.

To keep an agent's commands off your computer, turn on [Chats in Docker](../autonomous/docker#chats-in-docker) in its settings.

## Where things live

Everything is under `~/.caretaker/` (or `CARETAKER_HOME`): JSON for configuration, JSONL files for conversations and scheduler logs, and a small folder database for projects and tasks. Secrets such as API keys, tokens and passwords are encrypted at rest with AES-256-GCM, with the key stored next to them in a file only you can read. See [Files under ~/.caretaker](../reference/files).
