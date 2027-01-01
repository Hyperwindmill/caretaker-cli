---
"@hyperwindmill/caretaker-cli": patch
"webview-ui": patch
---

A task cycle stopped at its time limit says so in the thread, and where to raise it, instead of "This operation was aborted". It now counts as a cycle without progress, so after five in a row the task is paused: before, a model too slow for the limit started over for ever. The npm page presents caretaker as it is today.
