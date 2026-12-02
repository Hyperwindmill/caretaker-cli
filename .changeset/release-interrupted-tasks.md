---
"@hyperwindmill/caretaker-cli": patch
---

A task whose cycle was interrupted by a stop (shutdown, crash, killed process) no longer stays locked forever: when the web server starts, the scheduler releases it, marks the interrupted cycle aborted and notes it on the task, and the task resumes on the next tick.
