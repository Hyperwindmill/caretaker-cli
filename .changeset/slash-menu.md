---
'@hyperwindmill/caretaker-cli': minor
'webview-ui': minor
'caretaker-vscode': minor
'caretaker-types': minor
---

Typing `/` in the chat opens a menu with the commands and skills of the agent's active plugins, in the web GUI, the desktop app, the VSCode sidebar and the TUI. Skills can now be launched by hand: `/skill-name request` loads the skill at once instead of leaving the choice to the model. Slash commands, which only the TUI expanded, now work on every chat surface. The conversation keeps what you typed.

For an ACP agent the menu lists the commands the agent itself advertises, with their argument hints; a new chat offers the last list that agent sent. Its commands now also work in the first message of a chat, or when caretaker has memories to add: they are sent on their own, because the agent only recognizes a command at the start of the prompt.
