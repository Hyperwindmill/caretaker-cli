---
name: project-setup
description: Use in a session on the owner's computer when they ask to set up, enable or update caretaker-tasks for a Claude Project, or say the project's coordinator does not have the project-coordinator skill. Builds a small plugin holding only that skill from the installed plugin and saves it to the owner's claude.ai account, where the coordinator's cloud session loads it.
---

# Project setup

A Claude Project's coordinator runs in the cloud, where the plugins installed
on this computer do not exist. It loads the plugins saved on the owner's
claude.ai account instead. This skill puts the `project-coordinator` skill
there, and nothing else of the plugin: the board's page and the other skills
are of no use to a coordinator.

Run it once, and again after every update of the caretaker-tasks plugin: the
copy on the account does not follow the installed one.

## 1. Build the folder

The source is the installed plugin this skill was loaded from: its root is two
folders above this skill's folder (the one holding `.claude-plugin/plugin.json`
and `skills/`). Never take the files from a repository checkout or from the
network.

Make `~/.claude/caretaker-tasks/coordinator-plugin/` anew (remove it first if
it exists) with exactly three files:

| File in the folder | Content |
|---|---|
| `skills/project-coordinator/SKILL.md` | a copy of the plugin's `skills/project-coordinator/SKILL.md` |
| `skills/board-setup/suggested-agents.md` | a copy of the plugin's `skills/board-setup/suggested-agents.md`: the default role prompts, at the path the coordinator skill names. No `SKILL.md` goes beside it, so it is not a skill there |
| `.claude-plugin/plugin.json` | the plugin's own `.claude-plugin/plugin.json` with two fields changed, below |

Copy the two Markdown files byte for byte: do not rewrite, shorten or
"improve" them. In the manifest keep every field, the `version` included, and
set:

```json
{
  "name": "caretaker-tasks-coordinator",
  "description": "The Claude Project side of a caretaker-tasks board: the coordinator runs each plan, develop and review cycle in a project thread and keeps the tasks up to date."
}
```

## 2. Save it to the account

Save the folder to the owner's claude.ai account with the tool that does
(`SavePlugin`; search your tools for it if it is not loaded). The tool asks
the owner itself before anything is sent, and replaces an earlier copy of the
same name. Pass its result on as it is.

If you have no such tool, give the owner the folder's path and ask them to
upload it themselves at `https://claude.ai/customize/plugins`. Never send the
files any other way.

## 3. Tell the owner what is next

- The skill reaches the project as
  `caretaker-tasks-coordinator:project-coordinator`. A coordinator already
  running may see it only in a new session.
- In the Claude Project, ask the coordinator to use it on the board: its own
  setup (the board, the board project, the roles, the brief) happens there.
- The board project needs *Worked on by a Claude Project* ticked in its form,
  or the installed app runs the same tasks.
