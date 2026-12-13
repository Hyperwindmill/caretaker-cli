---
name: board-setup
description: Use when the user asks to set up, create, recreate or update the task board of this session, or when another caretaker-tasks skill finds no board recorded for the current working directory. Publishes the ready-made board page shipped with this skill as an artifact with a database, and records which artifact belongs to this master session.
---

# Board setup

The task board is an artifact: a page plus a document database. The page is
already written. It ships with this skill in the `board/` folder next to this
file: `index.html`, its stylesheet, its scripts (`*.js`, ES modules that import
each other by relative path) and `logo.png`. The page is all of them together:
publish every file of the folder, as it is. Do not rewrite, restyle, merge or
"improve" them: the other skills and the page agree on one data model, and an
edited copy drifts from the one in the repository.

One master session owns one board. The link between them is a local file,
`~/.claude/caretaker-tasks/boards.json`, an object keyed by the master
session's absolute working directory:

```json
{ "/abs/path/of/master/cwd": { "slug": "<artifact slug>", "url": "<artifact url>" } }
```

## Create a board

1. Read `~/.claude/caretaker-tasks/boards.json`. If it already has an entry for
   the current working directory, stop and tell the user the board exists
   (give the url). Create a second one only if they ask for it.
2. List the `board/` folder and publish every file in it from disk as a new
   artifact, title `Caretaker tasks`, icon `checklist`. Use the tool that
   publishes files from disk, each file's absolute path served under its own
   name, with no folder in front (`index.html`, `board.css`, `main.js`, …,
   `logo.png`). Take the names from the listing, not from this text. When no
   such tool exists, stop and tell the user: `index.html` alone is a page
   without style or behaviour, so the board cannot be published as one
   document.
3. Declare the capabilities on the new artifact: `{"db": {}, "desktop": {}}`.
   Read the stored declaration first if the tool asks for the live version.
4. Write the entry for the current working directory into `boards.json`
   (create the folder and the file when missing, keep the other entries).
5. Give the user the url. The board starts empty and private to them. Tell
   them the board also installs as a desktop app ("Install as app" in the
   artifact's menu, in the Claude desktop app): installed, it keeps a tray
   icon and runs the work cycles itself.

## Update an existing board

When the user asks to update the board to the version shipped with the plugin:
read the entry, then republish every file of `board/` to that slug (base
version from the artifact's current state), replacing the artifact's own files
so that one no longer in the folder is removed. The data is kept: it lives in
the database, not in the page. If the stored declaration lacks `desktop`, declare
`{"db": {}, "desktop": {}}` first, then republish. Warn the user before you
republish: a new version reloads the installed app, which stops a cycle that is
running, and the app asks for its permissions again.

## Rules

- Never put seed or example data into the database.
- Never publish the board anywhere but the user's own private artifact. Sharing
  is theirs to do from the artifact's page.
- No secrets in the database: it is stored on claude.ai.
