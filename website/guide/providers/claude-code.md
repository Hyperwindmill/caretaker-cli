# Claude Code

::: warning Deprecated
The `claude-code` provider type still works and is still supported, but new setups should use [ACP](./acp) with **Claude Agent** (`@agentclientprotocol/claude-agent-acp`) from the registry. This provider type will be removed in a future release.
:::

## Migrating to ACP

1. **Settings → Providers → Add Provider**, type **External agent (ACP)**, agent **Claude Agent**. The command and arguments are filled in for you.
2. Edit each agent that uses the Claude Code provider and switch it to the new provider.
3. Your Claude login carries over: the ACP adapter uses the same credentials in `~/.claude`.

What changes:

- **Permission mode.** Claude Code's `permissionMode` setting has no direct equivalent. ACP asks before sensitive actions and caretaker shows a confirmation card for each request. To pin a mode such as `acceptEdits`, set the agent's ACP **session mode**.
- **Strict MCP config.** The *strict MCP* switch is specific to this provider type. ACP agents receive the MCP servers you configured on the agent.
- **Project context.** Both read your `CLAUDE.md` themselves, so caretaker leaves it out of the prompt in both cases.

## How it works today

For existing setups: a provider of type `claude-code` runs each turn through your local `claude` CLI (`claude -p`, streaming JSON) instead of an HTTP API. Claude Code must be installed and already logged in. caretaker never handles its credentials. On Windows with an npm install, set the provider command to the full path of `claude.exe`.

- **Tools and permissions** are Claude Code's own. caretaker's tool picker does not apply. The permission mode is the agent's setting, otherwise the one in your `~/.claude/settings.json`, otherwise `acceptEdits`. Scheduled and autonomous runs bypass permissions, because nobody is there to answer, except planning and Docker-isolated runs, which use a restricted allowlist instead.
- **Sessions** resume the same Claude Code session turn after turn, so context stays continuous.
- **MCP servers** from the agent are merged with your own `~/.claude` MCP configuration, unless the agent has **Strict MCP config** on.
- **Autonomous task tools** reach the agent through a local bridge that only the web server starts.

> This uses your local Claude Code session; Anthropic may bill programmatic use as extra usage.

*Claude and Claude Code are trademarks of Anthropic, PBC. caretaker is an independent open-source project, not affiliated with, endorsed or sponsored by Anthropic.*
