---
"@hyperwindmill/caretaker-cli": patch
---

caretaker-tasks board: on Windows, a cycle started through an npm `.cmd` script (such as `claude.cmd`) no longer fails at once. The script's path is now quoted instead of escaped, so `cmd.exe` finds it.
