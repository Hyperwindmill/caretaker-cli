# Use from Claude Code

`caretaker-cli mcp` serves caretaker's task and project tools over stdio to any MCP client. A Claude Code session editing your repository can then read and steer your autonomous tasks the same way caretaker's own agents do: create a task, check its state, add a note, unblock it.

## Register it

The quickest way:

```bash
caretaker-cli config claude
```

It checks that the `claude` CLI is installed and registers the server in your user-level Claude Code configuration. Running it again changes nothing. Or by hand:

```json
// .mcp.json — or: claude mcp add caretaker -- caretaker-cli mcp
{ "mcpServers": { "caretaker": { "command": "caretaker-cli", "args": ["mcp"] } } }
```

## What it exposes

The `task_*` and `project_list` tools, the email tools and the memory reader. No file, shell or edit tools: your client has its own.

## Security model

No web server and no token are needed. The server works on the `CARETAKER_HOME` it inherits from the client's environment, and anyone who can start it could already edit that folder directly. It has no network listener.
