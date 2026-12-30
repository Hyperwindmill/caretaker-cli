# Core concepts

## Agent identities

caretaker is built around having several agents that mean different things to you: a code agent rooted in one repository with a focused toolset, a writing agent in your notes folder with no shell, a research agent with read-only tools. Each agent has its own model, system prompt, working directory, allowed tools, plugins, MCP servers and chat history. You switch between them, and they don't bleed into each other.

![Agent settings with the tool picker](/screenshots/agent-settings.png)

## Closed by default

A new agent has **no tools**. You opt in one by one in the tool picker, where every tool has three states:

- **Off**
- **Allow**: the agent may call it
- **Ask**: the agent may call it, but every call stops for your confirmation

The picker shows the built-in tools and, below them, one group per [MCP server](../extending/mcp), whose tools follow the same three states. A filter and the *Set visible* buttons change many tools at once.

When an agent calls an *Ask* tool, a confirmation card offers **Run once**, **Always (this session)** or **Reject**. "Always" lasts for the session only, so a restart restores caution. A confirmation that fails counts as a reject. In the web and desktop app a second model can answer in your place: see [Supervisor](./supervisor).

There is no implicit shell and no implicit file write. The only tool every agent always gets is `get_agent_context`, a read-only look at the agent's own token usage. Two more groups appear on their own, only when they have something to do: the skill and command tools when the agent has an active plugin, and the memory reader when memory is configured.

## The caretaker prelude

What makes an agent a *caretaker* agent is a short system prompt placed before everything else. It asks the model to **care about the goal** (the task succeeds only when you are satisfied), **care about the environment** (never take a harmful action) and **care about the project** (leave it better than it was, and push back when the requested path would not).

The full system prompt is assembled on every turn, always in the same order:

1. the caretaker prelude
2. your agent's own system prompt
3. project context: `AGENTS.md` and its common alternatives, found by walking up from the agent's working directory, plus `~/.caretaker/AGENTS.md` for rules that apply everywhere. `@<file>` references are resolved once.
4. a runtime-info block: the agent's name, model, provider and working directory
5. relevant memories, when memory is configured

Plugin skills are not part of it: the agent loads them on demand (see [Plugins](../extending/plugins)).

Files are capped at 100 KB each and 250 KB in total.

## A soft filesystem jail

File tools refuse paths outside the agent's working directory and do not follow symlinks out of it. `write` refuses to overwrite a file the agent has not read. `edit` and `multiedit` need an exact match of the text they replace. `delete` removes one file or one empty directory, never a tree. `move` never overwrites an existing destination.

None of this is a security boundary against an attacker. It stops the ordinary accidents that happen every day. The repository's `SECURITY.md` describes the actual security model.

## Where things live

Everything is under `~/.caretaker/` (or `CARETAKER_HOME`): JSON for configuration, JSONL files for conversations and scheduler logs, and a small folder database for projects and tasks. Secrets such as API keys, tokens and passwords are encrypted at rest with AES-256-GCM, with the key stored next to them in a file only you can read. See [Files under ~/.caretaker](../reference/files).
