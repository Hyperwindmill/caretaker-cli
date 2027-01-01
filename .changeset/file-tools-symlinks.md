---
"@hyperwindmill/caretaker-cli": patch
---

The file tools refuse symbolic links that lead outside the working directory and the agent's folder. `glob` and `grep` leave out what is behind such a link, and no longer climb out with a `..` or absolute pattern. `delete` and `move` act on the link itself.
