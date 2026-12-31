# Sub-agents

Turn on `list_agents` and `invoke_agent` for an agent (they are ordinary tools in the picker) and it can delegate work in two ways:

- **Named**: `invoke_agent({ name, task })` runs one of your configured agents. Fields the child leaves empty (provider, model, tools, plugins, MCP servers, folder) are inherited from the caller. The child's **system prompt and max turns are never inherited**, because they are its identity. An agent cannot invoke itself.
- **Anonymous**: `invoke_agent({ task })` without a name starts a temporary generic agent that inherits everything from the caller but has no system prompt of its own: the task is the prompt. It suits a side investigation that should not fill the parent's history, and it works even with a single agent configured.

Nesting stops at depth 5. Confirmation cards still apply inside sub-agents, so you stay in control of every tool call that asks first. A tool asks when either agent has it on *Ask*: the one you are chatting with or the sub-agent.

A sub-agent works where its caller works, a project the chat was moved into with `set_workspace` included. Its own [folder](../introduction/core-concepts#the-agent-s-folder) comes along: the files its system prompt cites with `@` are read from there, and its file tools reach it.
