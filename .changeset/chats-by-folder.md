---
"@hyperwindmill/caretaker-cli": minor
"webview-ui": minor
"caretaker-vscode": patch
---

In the web and desktop app, conversations are now organised by the folder they work in, no longer by agent. The sidebar lists those of all agents, grouped by project or folder with the last used on top and by date inside; a menu shows one agent's only. A new conversation starts anywhere: choose its folder and its agent above the message box. A plain folder can be registered as a project from the sidebar.
Every conversation keeps its own folder, on every surface: giving an agent another folder no longer moves its past conversations, and memories are filed under the project the conversation worked in. The `/` menu of an ACP agent remembers its commands per folder.
