---
'@hyperwindmill/caretaker-cli': minor
'webview-ui': patch
'caretaker-types': patch
---

The command is now `caretaker`. `caretaker-cli` stays as an alias, so existing scripts, MCP configurations and the caretaker-tasks board keep working. `caretaker config claude` registers `caretaker mcp` for new setups. If another program already installed a `caretaker` command, npm refuses the install with `EEXIST`: remove that program first.
