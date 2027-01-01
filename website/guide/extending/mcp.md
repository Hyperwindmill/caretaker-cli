# MCP servers

caretaker is an MCP client. Configure servers in **Settings → MCP**, or get them from a [plugin](./plugins), then choose on each agent which of their tools it may use.

- **Transports**: stdio, plus HTTP / SSE.
- **Naming**: a server's tools become `mcp__<server id>__<tool>` on the agent, next to the built-in tools.
- **Per tool, like every other tool**: in the agent's tool picker each enabled server has its own group, listing the server's tools live when you open it. Every tool is **Off**, **Allow** or **Ask**, exactly like a built-in one, and an *Ask* tool stops for a [confirmation card](../introduction/core-concepts#closed-by-default).
- **All tools**: the first entry of a server's group grants every tool the server offers, including tools it adds later. It is either that or a pick of single tools, not both: while *All tools* is on, the single tools are greyed out.
- **Mounting follows the choice**: an agent connects to a server only when at least one of its tools is on. Turn them all off and the server is no longer used by that agent.
- **Agents from earlier versions**: an agent that already had a server ticked keeps all its tools. The picker shows that server as *All tools: Allow*, and saving the agent records it.
- **Connections** are pooled and reused across runs. Credentials are stored encrypted.
- **Servers that do not answer**: an agent goes on without them. An [external agent](../providers/acp) says so in the chat; once the server answers again, start a new chat to have its tools.

[Claude Code](../providers/claude-code) and [ACP agents](../providers/acp) are different: they run their own tools, so their form keeps a plain list of servers to tick, and the agent's own permission model decides about each tool. ACP agents receive the ticked servers directly when their session starts.

caretaker is also an MCP *server*: `caretaker mcp` exposes its task and project tools to other clients. See [Use from Claude Code](../integrations/claude-code-mcp).
