---
"@hyperwindmill/caretaker-cli": patch
---

The `bash` tool now runs each host command in its own process group: a timeout or a Pause ends everything the command started, and the call returns even when a leftover process still holds its output (a test runner left behind used to keep a task cycle running for hours). Members that ignore SIGTERM get SIGKILL after 2 s, and commands still running are killed when caretaker exits.
