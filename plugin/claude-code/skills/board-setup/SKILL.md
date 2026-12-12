---
name: board-setup
description: Use when the user asks to set up, create, recreate or update the task board of this session, or when another caretaker-tasks skill finds no board recorded for the current working directory. Publishes the ready-made board page shipped with this skill as an artifact with a database, and records which artifact belongs to this master session.
---

# Board setup

The task board is an artifact: a page plus a document database. The page is
already written. It ships with this skill as `board/index.html`, next to this
file. Publish it as it is. Do not rewrite, restyle or "improve" it: the other
skills and the page agree on one data model, and an edited copy drifts from the
one in the repository.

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
2. Publish `board/index.html` from disk as a new artifact, title `Task board`,
   icon `checklist`. Use the tool that publishes files from disk, with the
   file's absolute path served as `index.html`. Only when no such tool exists,
   read the file and publish its content unchanged.
3. Declare the database on the new artifact: capabilities `{"db": {}}`. Read
   the stored declaration first if the tool asks for the live version.
4. Write the entry for the current working directory into `boards.json`
   (create the folder and the file when missing, keep the other entries).
5. Give the user the url. The board starts empty and private to them.

## Update an existing board

When the user asks to update the board to the version shipped with the plugin:
read the entry, then republish `board/index.html` to that slug (base version
from the artifact's current state). The data is kept: it lives in the
database, not in the page. Keep the declaration as it is.

## Rules

- Never put seed or example data into the database.
- Never publish the board anywhere but the user's own private artifact. Sharing
  is theirs to do from the artifact's page.
- No secrets in the database: it is stored on claude.ai.
