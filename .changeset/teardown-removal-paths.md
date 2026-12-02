---
"@hyperwindmill/caretaker-cli": minor
---

Every path that removes a task worktree now runs the project's `teardownCommands` first, exactly once, in order: task DONE (heartbeat and review finalize), manual discard (endpoint and MCP tool), and task deletion. Teardown failures are recorded as a system message on the task and never block the removal. On discard, teardown and container removal moved after the gating push, so an aborted discard keeps the resources with the worktree.
