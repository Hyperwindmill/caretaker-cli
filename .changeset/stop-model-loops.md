---
"@hyperwindmill/caretaker-cli": minor
"caretaker-vscode": minor
"webview-ui": minor
---

A model that goes round in circles is stopped. When it keeps writing the same text, the same reasoning or the same piece of a command, or makes the same call 20 times in a row with the same result, caretaker ends the turn, closes the connection to the provider and says why. The repeated part is not kept in the conversation. In a task it counts as a cycle without progress. It works with the models reached through an API (Ollama, OpenAI, Anthropic and the others), not with Claude Code and ACP agents.
