---
'@hyperwindmill/caretaker-cli': patch
---

Starting `caretaker` no longer prints YAML warnings about a plugin's skill, agent or command whose frontmatter has an unquoted `{{ placeholder }}`, nor the `[shell-env] Probed …` line, which went to standard output and so also ended up in `caretaker run --output json`. A shell probe that fails is still reported.
