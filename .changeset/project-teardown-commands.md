---
"@hyperwindmill/caretaker-cli": minor
"webview-ui": minor
"caretaker-types": minor
---

Projects can define `teardownCommands`, run once before a task worktree is removed (task done, discard, deletion) to release what `bootstrapCommands` set up. Failures are noted on the task and never block the removal.
