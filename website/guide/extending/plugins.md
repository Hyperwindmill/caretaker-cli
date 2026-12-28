# Plugins, skills & commands

A plugin source is a git repository or a local folder. Add sources in **Settings → Plugins** (or in the TUI), then let each agent opt in to the plugins it should see. caretaker understands four layouts:

- a Claude Code **marketplace** (`.claude-plugin/marketplace.json`)
- a Claude Code **plugin** (`.claude-plugin/plugin.json`)
- a plugin made only for caretaker (`.caretaker-plugin/extensions.json` with a `name`)
- a plain folder of skills (every `**/SKILL.md`)

So the plugins you already use with Claude Code work here too.

## What a plugin can bring

- **Skills**: markdown instructions. The agent sees a list and loads a skill only when it needs it, through the `list_skills` and `read_skill` tools.
- **Slash commands**: type `/name args` in the chat. Arguments expand into `$1…$9` or `$ARGUMENTS`. The agent can call them too, with `list_commands` and `invoke_command`.
- **Agents**: extra agents that appear next to the ones you created.
- **MCP servers**: see [MCP servers](./mcp).
- **Extensions**: additions to caretaker's own interface, off until you turn them on. See [Extensions](./extensions).

The skill and command tools appear on an agent automatically, but only when it has at least one active plugin.

## Refresh and removal

Sources are refreshed from the settings screen. A refresh that fails keeps the last good version, so an outage never strips plugins from a running session. Agents and MCP servers that came from a plugin are removed together with it.

Private git sources can carry an access token, which is stored encrypted.
