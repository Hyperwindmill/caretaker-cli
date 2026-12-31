---
"@hyperwindmill/caretaker-cli": minor
"webview-ui": minor
---

An agent's folder is now the place for its own files, and no longer only the directory it works in. `@` references in the system prompt are always read from it, and the file tools reach it wherever the agent works; ACP agents and Claude Code get it as an additional directory. In autonomous tasks, a folder that overlaps the repository stays out of reach. A sub-agent with a folder of its own now works in its caller's directory instead of that folder.
The agent form now calls the field "Agent's Folder" and explains it.
