---
"@hyperwindmill/caretaker-cli": patch
---

The supervisor no longer stops the git commits of autonomous tasks because it "cannot verify the branch". caretaker now tells it what kind of run it is judging (a chat, a chat that coordinates, a task and its role, a scheduled service) and how git is set up there: the worktree, its branch and the one checked out at that moment.
