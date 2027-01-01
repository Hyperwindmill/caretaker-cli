---
"@hyperwindmill/caretaker-cli": minor
"webview-ui": minor
"caretaker-types": minor
---

In the web GUI and the desktop app the panel on the right of the chat has a first tab, **Details**: where the conversation works, with its branch and worktree, whether the agent works on the spot or coordinates tasks, its container, how full the context is, the canvases you closed and the agent. The title bar and the row under the message box keep only what you need at a glance. The panel has one width for all its tabs, the one you drag it to, and can be closed.

Extensions can add a section to it, with the new point `ui.panel`. `ui.backdrop` works as before, and a page can tell whether the panel is on screen, so that a plugin can use both. The menus of `ui.composer` are now in the panel instead of above the message box.
