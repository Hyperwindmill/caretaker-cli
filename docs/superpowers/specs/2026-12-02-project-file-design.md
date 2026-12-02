# Shared project file and remote import — design

## Intent

A team working on the same repository wants caretaker's project settings (bootstrap,
teardown, container image, budgets, phase gates) to travel with the repo, so whoever adds
the project inherits them instead of retyping them. Separately, adding a project should be
able to pick up the repo's remote instead of making the user paste it.

## Goals

- `.caretaker/project.json` in the project directory carries the team-shareable settings.
- Creating a project whose directory contains the file pre-fills the form from it.
- Writing the file is opt-in, per project, via a persisted checkbox: with it on, saving that
  project rewrites the file; with it off, local customisations never touch the colleagues' file.
- A form notice when the file on disk differs from the project's local values, with a
  Reimport button, so a colleague's change is not overwritten blindly.
- An "Import" button next to Repository URL reads the directory's `origin`.

## Non-goals

- No automatic sync: the file is never re-read behind the user's back, and never written
  outside an explicit save of that project in the GUI. Projects changed through the REST
  API do not sync — API users fill fields by hand.
- caretaker never commits the file. The user commits it.
- No import/export for managed clones (blank `workingDir`): the file is not on disk before
  the clone, and nobody commits from the managed clone.
- No agent tool, no TUI/VSCode surface (the Projects tab is web-only already).

## Anti-goals

- Commands from a repo file running before the user has seen them. Import only fills the
  form; nothing runs until the user saves.
- A remote silently set on the project: `repositoryUrl` makes caretaker `remote set-url`
  and `pull --ff-only` inside the user's working copy, so it is only ever set by the user
  clicking Import (and then saving).

## Approaches

- **A. Server-side, state-driven**: `saveConfig` rewrites the file for every flagged project.
  Rejected: `saveConfig` runs for any settings change, so after a `git pull` an unrelated save
  (a provider) would overwrite a colleague's change with stale local values.
- **B. Form-driven (chosen)**: the flag is persisted on the project, but only a dedicated route,
  called by the form when that project is saved with the box ticked, writes the file. The
  form reads the file when it opens and warns on divergence.

## Design

**File format** — `<dir>/.caretaker/project.json`, a JSON object with these optional keys:
`bootstrapCommands` (string[]), `teardownCommands` (string[]), `dockerImage` (string),
`maxRunSeconds` (positive integer), `planningEnabled`, `reviewEnabled`, `sddEnabled`
(booleans). Personal or secret fields (agents, `workingDir`, `repositoryUrl`, token) are
never in it. Written with a fixed key order, 2-space indent, trailing newline, unset fields
omitted, via the atomic tmp+rename write; the `.caretaker/` dir is created when missing.
Reading ignores unknown keys; a key with the wrong type, or invalid JSON, is an error and
nothing is imported. A key absent from the file means "unset" on import (the file is the
truth for the shared fields).

**Types** — `ProjectConfig.syncProjectFile?: boolean | null` (the checkbox).

**Routes** (web server, main port, served on the API port like other `/api/*`):
- `GET /api/projects/inspect?dir=<abs path>` → `{ remote: string | null, projectFile:
  ProjectFileSettings | null, projectFileError?: string }`. `remote` is
  `git remote get-url origin` run in `dir` (null when not a repo / no origin), normalised:
  `git@host:path` and `ssh://git@host/path` become `https://host/path`, userinfo in an
  https URL is stripped, anything else is returned as-is (the form's existing validation
  then speaks). Takes a directory, not a project id, because a project being created has none.
- `POST /api/projects/project-file` body `{ dir, settings }` → writes the file. The settings
  travel in the body instead of being read from the stored project because the form saves
  the config over the WebSocket with no ack, and a read could race that save. 400 when `dir`
  is not an absolute path to an existing directory or the settings are invalid. The form
  never calls it for a managed clone (no `workingDir`).

**Form** (`ProjectsTabSettings.tsx`):
- Create: when the working directory field settles on a path, call inspect; if a file is
  found, fill the shared fields and show "Imported from .caretaker/project.json". The
  remote is not touched.
- Edit: inspect on open; if the file exists and differs from the project's shared fields,
  show a notice with a Reimport button (fills the form, does not save).
- An Import button next to Repository URL fills the field from `remote` (disabled when
  there is no directory or no remote).
- A "Keep .caretaker/project.json in sync" checkbox (hidden without `workingDir`). On save
  with it ticked, after `saveConfig` the form calls the write route; a failure is shown
  in the form.

Pure helpers (normalising the remote, parsing/validating/serialising the file, comparing
file vs project) live in one module with co-located tests; the comparison helper is shared
by the form through `caretaker-types` or a webview util as the builder sees fit.

## Left to the builder

Exact debounce for inspect on the directory field, notice copy, where the helpers live,
README/CLAUDE.md wording, changeset (minor).
