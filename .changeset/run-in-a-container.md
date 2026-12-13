---
"@hyperwindmill/caretaker-cli": minor
---

`caretaker-cli run --docker-container <name>` runs the agent's shell commands inside a container the caller keeps running, with the working directory mounted at the same path: the isolation autonomous tasks already had, for one-shot runs (native and Claude Code agents; ACP agents are refused). Docker isolation also no longer assumes POSIX host paths: a Windows drive path is mounted and used inside the container as `/c/…`, and the Claude Code hook quotes its paths, so a working directory with spaces works. The Windows path handling has not been run on Windows yet.
