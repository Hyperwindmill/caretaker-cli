---
"@hyperwindmill/caretaker-cli": minor
"caretaker-desktop": minor
"webview-ui": minor
---

Web and desktop: the panel beside the chat has a **+** that opens tools, and the first is a terminal. It is a shell of yours in the conversation's folder (its worktree or its Docker container, when it has one), which goes on when the page is closed and can be opened from several windows. An agent allowed `mcp__terminal__*` can read it on demand, without typing in it; on for new agents, off for the existing ones.

The terminal runs on Microsoft's `node-pty`, an optional dependency at an exact version: where it does not load, everything else works as before.
