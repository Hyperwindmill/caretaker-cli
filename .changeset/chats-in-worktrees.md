---
"@hyperwindmill/caretaker-cli": minor
"webview-ui": minor
---

A new conversation can work in a git worktree of its own, in the web GUI and the desktop app: a branch made from the last commit of its folder, where the project's bootstrap commands run first, in the chat's container when it has one. Your folder stays as it is. **Close the worktree** in the panel beside the chat commits what is left, runs the teardown commands and removes it, keeping the branch; archiving or deleting the conversation does the same. Every conversation in a repository now shows the branch it is on.
