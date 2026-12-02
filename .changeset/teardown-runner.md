---
"@hyperwindmill/caretaker-cli": minor
---

`runTeardown` runs a project's `teardownCommands` in order, in the task container when there is one, never throwing and never stopping at a failure. Host entries run in their own process group with a 5-minute per-entry timeout; on timeout the whole group is killed, so a hung command cannot stall the scheduler. `discardWorktree` gains a `beforeRemove` hook used by the removal paths to run teardown after the push, before the worktree goes.
