# Shared Project File and Remote Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `.caretaker/project.json` carries a project's team-shareable settings: import fills the project form, a persisted checkbox writes it back on save, and an Import button fills Repository URL from `origin`.

**Architecture:** One pure-ish module `packages/cli/src/lib/project_file.ts` owns the format (parse, serialise, compare), remote normalisation and the disk/git I/O. Two web-server routes expose it (`GET /api/projects/inspect`, `POST /api/projects/project-file`). The project form calls them; the file is written only when that project is saved from the GUI with the box ticked.

**Tech Stack:** TypeScript ESM, Hono, React (webview-ui), node:test via tsx.

**Spec:** `docs/superpowers/specs/2026-12-02-project-file-design.md`

## Global Constraints

- File path: `<dir>/.caretaker/project.json`. Keys, all optional: `bootstrapCommands` (string[]), `teardownCommands` (string[]), `dockerImage` (string), `maxRunSeconds` (positive integer), `planningEnabled`, `reviewEnabled`, `sddEnabled` (booleans). Never agents, `workingDir`, `repositoryUrl`, token.
- Written in exactly that key order, 2-space indent, trailing newline, unset fields omitted (empty arrays and blank strings count as unset), via `atomicWriteFile` (tmp + rename); `.caretaker/` created when missing.
- Reading ignores unknown keys; wrong type or invalid JSON → error, nothing imported. A key absent from the file = unset on import.
- Nothing runs on import: it only fills the form. `repositoryUrl` is set only by the user clicking Import. caretaker never commits the file.
- No import/export for managed clones (blank `workingDir`). REST-API project changes never write the file.
- Both new routes are GUI internals: **not** added to `openapi.ts` (so the orchestrator allowlist does not reach them).
- Changeset: minor, all five packages (fixed group).

## Review Focus

1. SSH remote with a port and no `.git` suffix (`ssh://git@host:2222/org/repo`) → `https://host/org/repo` (the SSH port dropped, not carried into https). Test in Task 1.
2. An `origin` with a token in it (`https://user:tok@host/x.git`) → the token never reaches the response or the field. Test in Task 1.
3. A file written by a newer caretaker with extra keys → imported, extra keys ignored, not an error. Test in Task 1.
4. `dir` that does not exist, or is not a git repo → `200 { remote: null, projectFile: null }`, never 500. Test in Task 2.
5. Tri-state `false` vs absent: `reviewEnabled: false` round-trips as `false`; absent comes back `null` (inherit), not `false`. Tests in Tasks 1 and 3.

---

### Task 1: Project file module

**Files:**
- Modify: `packages/types/src/index.ts` (next to `ProjectConfig`)
- Create: `packages/cli/src/lib/project_file.ts`
- Test: `packages/cli/src/lib/project_file.test.ts`

**Interfaces:**
- Produces (types, `caretaker-types`):
  ```ts
  export type ProjectFileSettings = {
    bootstrapCommands?: string[]; teardownCommands?: string[]; dockerImage?: string;
    maxRunSeconds?: number; planningEnabled?: boolean; reviewEnabled?: boolean; sddEnabled?: boolean;
  };
  export type ProjectInspect = {
    remote: string | null; projectFile: ProjectFileSettings | null;
    projectFileError?: string; differs?: boolean;
  };
  // on ProjectConfig:
  /** Rewrite <workingDir>/.caretaker/project.json when this project is saved from the GUI. */
  syncProjectFile?: boolean | null;
  ```
- Produces (`lib/project_file.ts`):
  - `PROJECT_FILE_REL = '.caretaker/project.json'`
  - `parseProjectFile(text: string): ProjectFileSettings` — throws `Error` with a readable message (`Invalid JSON…`, `bootstrapCommands must be an array of strings`, `maxRunSeconds must be a positive integer`, …). Arrays: entries trimmed, blanks dropped; empty → key omitted. `dockerImage` trimmed, blank → omitted.
  - `projectFileFromConfig(p: ProjectConfig): ProjectFileSettings` — same omission rules; `null`/`undefined` → omitted.
  - `serializeProjectFile(s: ProjectFileSettings): string`
  - `sameProjectFile(a: ProjectFileSettings, b: ProjectFileSettings): boolean` — compares `serializeProjectFile` outputs.
  - `normalizeRemote(url: string): string`
  - `readProjectFile(dir: string): Promise<ProjectFileSettings | null>` — `null` on ENOENT/ENOTDIR, throws on invalid content.
  - `writeProjectFile(dir: string, s: ProjectFileSettings): Promise<void>` — `mkdir -p <dir>/.caretaker`, then `atomicWriteFile` (import it from `../cli/web/scheduler/telegram_window.js`).
  - `readOriginRemote(dir: string): Promise<string | null>` — `execFile('git', ['remote','get-url','origin'], { cwd: dir, env: commandEnv(), timeout: 10_000 })`, normalised; any failure → `null`.

- [ ] **Step 1: Write the failing tests** (`project_file.test.ts`, temp dirs via `mkdtemp`; set nothing in `CARETAKER_HOME`, this module does not touch it)

```ts
test('normalizeRemote', () => {
  assert.equal(normalizeRemote('git@github.com:org/repo.git'), 'https://github.com/org/repo.git');
  assert.equal(normalizeRemote('ssh://git@gitlab.com/org/repo.git'), 'https://gitlab.com/org/repo.git');
  assert.equal(normalizeRemote('ssh://git@host:2222/org/repo'), 'https://host/org/repo');
  assert.equal(normalizeRemote('https://user:tok@github.com/org/repo.git'), 'https://github.com/org/repo.git');
  assert.equal(normalizeRemote('https://github.com/org/repo.git'), 'https://github.com/org/repo.git');
  assert.equal(normalizeRemote('/srv/mirror.git'), '/srv/mirror.git');
});
test('parseProjectFile keeps known keys, ignores unknown, trims and drops blanks', () => {
  assert.deepEqual(
    parseProjectFile('{"bootstrapCommands":[" pnpm i ",""],"reviewEnabled":false,"future":1,"dockerImage":"  "}'),
    { bootstrapCommands: ['pnpm i'], reviewEnabled: false },
  );
});
test('parseProjectFile rejects bad types and bad JSON', () => {
  assert.throws(() => parseProjectFile('{'), /JSON/);
  assert.throws(() => parseProjectFile('[]'), /object/);
  assert.throws(() => parseProjectFile('{"bootstrapCommands":"pnpm i"}'), /bootstrapCommands/);
  assert.throws(() => parseProjectFile('{"maxRunSeconds":1.5}'), /maxRunSeconds/);
  assert.throws(() => parseProjectFile('{"maxRunSeconds":0}'), /maxRunSeconds/);
  assert.throws(() => parseProjectFile('{"sddEnabled":"yes"}'), /sddEnabled/);
});
test('serializeProjectFile: fixed order, omits unset, trailing newline', () => {
  const text = serializeProjectFile({ sddEnabled: false, bootstrapCommands: ['a'], maxRunSeconds: 600 });
  assert.equal(text, '{\n  "bootstrapCommands": [\n    "a"\n  ],\n  "maxRunSeconds": 600,\n  "sddEnabled": false\n}\n');
});
test('projectFileFromConfig drops personal fields, nulls and empties', () => {
  // ProjectConfig with agentId, workingDir, repositoryUrl, token, bootstrapCommands: [], planningEnabled: null, reviewEnabled: false, dockerImage: 'node:22'
  // → { dockerImage: 'node:22', reviewEnabled: false }
});
test('write then read round-trips and creates .caretaker/', async () => { /* writeProjectFile → readProjectFile deepEqual; file text === serializeProjectFile(s) */ });
test('readProjectFile returns null when missing, throws when invalid', async () => { /* missing dir and missing file → null; '{' on disk → throws */ });
test('readOriginRemote', async () => {
  // git init + `git remote add origin git@github.com:org/repo.git` → 'https://github.com/org/repo.git'
  // git init without origin → null; non-git dir → null; non-existent dir → null
});
```

- [ ] **Step 2: Run, expect FAIL** (module not found)

Run: `pnpm -F @hyperwindmill/caretaker-cli exec tsx --test packages/cli/src/lib/project_file.test.ts`

- [ ] **Step 3: Add the types to `packages/types/src/index.ts` and implement `lib/project_file.ts`**

`normalizeRemote`: `^git@([^:]+):(.+)$` → `https://$1/$2`; `ssh://` → parse with `URL`, rebuild `https://${hostname}${pathname}` (drops user and port); `https://` → `URL`, clear `username`/`password`, `toString()`; anything else unchanged. Then `pnpm -F caretaker-types build`.

- [ ] **Step 4: Run, expect PASS**; then `pnpm -F @hyperwindmill/caretaker-cli typecheck` clean.

- [ ] **Step 5: Commit** — `feat(projects): .caretaker/project.json format and origin remote normalisation`

---

### Task 2: Inspect and write routes

**Files:**
- Modify: `packages/cli/src/cli/web/server.ts` (next to the other `/api/projects` routes)
- Test: `packages/cli/src/cli/web/server.test.ts`
- Modify: `docs/superpowers/specs/2026-12-02-project-file-design.md` (the write route line, see Step 3)

**Interfaces:**
- Consumes: Task 1's `readOriginRemote`, `readProjectFile`, `parseProjectFile`, `projectFileFromConfig`, `sameProjectFile`, `writeProjectFile`, `ProjectInspect`.
- Produces:
  - `GET /api/projects/inspect?dir=<abs>&projectId=<id?>` → `ProjectInspect`. `dir` missing or not `path.isAbsolute` → 400. `readProjectFile` throwing → `projectFile: null, projectFileError: <message>`. `differs` present only when `projectId` names a stored project and a file was read: `!sameProjectFile(file, projectFileFromConfig(project))`.
  - `POST /api/projects/project-file` body `{ dir: string, settings: ProjectFileSettings }` → `{ ok: true }`. 400 when `dir` is not absolute or not an existing directory, or when `parseProjectFile(JSON.stringify(settings))` throws (its message as `error`). Write errors → 500 with the message.

- [ ] **Step 1: Write the failing tests** (new `describe('project file routes')` in `server.test.ts`, reusing its `createApp` and temp dirs)

```ts
// inspect, non-existent dir → 200 { remote: null, projectFile: null }
// inspect, relative dir → 400; missing dir param → 400
// inspect, git repo with origin git@github.com:org/repo.git and a valid file → remote 'https://github.com/org/repo.git', projectFile parsed
// inspect, invalid file on disk → projectFile null, projectFileError matches /JSON/
// inspect with projectId: saveConfig a project { bootstrapCommands: ['pnpm i'] }; file { bootstrapCommands: ['pnpm i'] } → differs false; file { bootstrapCommands: ['npm ci'] } → differs true
// POST project-file writes the serialised file (readFile === serializeProjectFile(settings))
// POST project-file with settings { maxRunSeconds: -1 } → 400 /maxRunSeconds/; dir not a directory → 400; nothing written
```

- [ ] **Step 2: Run, expect FAIL** (404s)

Run: `pnpm -F @hyperwindmill/caretaker-cli exec tsx --test --test-name-pattern='project file routes' packages/cli/src/cli/web/server.test.ts`

- [ ] **Step 3: Implement both routes.** The write route takes the settings in the body instead of reading the stored project, because the form saves the config over the WebSocket (`saveConfig`, no ack) and a route that reads the stored project could run before that save lands. Update the spec's `POST /api/projects/:id/project-file` bullet to this route and this reason.

- [ ] **Step 4: Run, expect PASS**; `pnpm -F @hyperwindmill/caretaker-cli typecheck` clean; `openapi.test.ts` still passes (routes deliberately not documented).

- [ ] **Step 5: Commit** — `feat(projects): inspect and project-file routes`

---

### Task 3: Project form, docs, changeset

**Files:**
- Modify: `packages/webview-ui/src/project_form_utils.ts`, test `packages/webview-ui/src/project_form_utils.test.ts`
- Modify: `packages/webview-ui/src/ProjectsTabSettings.tsx`
- Modify: `CLAUDE.md` (State on disk / projects paragraph: the file, the two routes, the checkbox, "GUI-only, undocumented in openapi.ts"), `README.md` (projects section: what goes in the file, import, the checkbox, the Import button, that caretaker never commits it)
- Create: `.changeset/<name>.md` (minor, five packages)

**Interfaces:**
- Consumes: Task 2's routes, Task 1's `ProjectFileSettings` / `ProjectInspect` / `ProjectConfig.syncProjectFile`.
- Produces (`project_form_utils.ts`):
  ```ts
  export type ProjectFileFormFields = {
    bootstrapText: string; teardownText: string; dockerImage: string; maxRunSecondsText: string;
    planningEnabled: boolean | null; reviewEnabled: boolean | null; sddEnabled: boolean | null;
  };
  export function projectFileToForm(s: ProjectFileSettings): ProjectFileFormFields; // absent → '' / null; arrays joined with '\n'
  export function formToProjectFile(f: ProjectFileFormFields): ProjectFileSettings;  // same parsing the form's save already does (split lines, trim, drop blanks; positive int or omitted); null → omitted
  ```

- [ ] **Step 1: Write the failing tests**

```ts
test('projectFileToForm: absent keys become empty / inherit', () => {
  assert.deepEqual(projectFileToForm({ bootstrapCommands: ['a', 'b'], reviewEnabled: false }), {
    bootstrapText: 'a\nb', teardownText: '', dockerImage: '', maxRunSecondsText: '',
    planningEnabled: null, reviewEnabled: false, sddEnabled: null,
  });
});
test('formToProjectFile round-trips and omits unset', () => {
  const s = { bootstrapCommands: ['a'], maxRunSeconds: 600, reviewEnabled: false };
  assert.deepEqual(formToProjectFile(projectFileToForm(s)), s);
  assert.deepEqual(formToProjectFile(projectFileToForm({})), {});
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `pnpm -F webview-ui exec tsx --test packages/webview-ui/src/project_form_utils.test.ts`

- [ ] **Step 3: Implement the helpers, then wire `ProjectsTabSettings.tsx`:**
  - State: `syncProjectFile` (from `proj.syncProjectFile === true` / `false` on create), `inspect: ProjectInspect | null`, `importNotice: string | null`.
  - Effect on `workingDir`: debounce 400 ms; only for an absolute path (`/…` or `X:\…`); `fetch('/api/projects/inspect?dir=…' + (editingProject ? '&projectId=…' : ''))`; ignore a stale response (dir changed since).
  - Create mode: when `inspect.projectFile` arrives for a dir not yet imported, apply `projectFileToForm` to the seven fields and set notice `Imported from .caretaker/project.json — review before saving.` `projectFileError` → notice `.caretaker/project.json not imported: <error>`.
  - Edit mode: `inspect.differs` → notice `.caretaker/project.json in the repo differs from this project.` plus a **Reimport** button (applies `projectFileToForm`, does not save).
  - **Import** button beside the Repository URL input: enabled only when `inspect?.remote`; click → `setRepositoryUrl(inspect.remote)`.
  - Checkbox `Keep .caretaker/project.json in sync`, rendered only when `workingDir.trim()`; saved as `syncProjectFile` on create and edit.
  - Save: after `postMessage(saveConfig)`, when `syncProjectFile && trimmedDir`, `POST /api/projects/project-file { dir: trimmedDir, settings: formToProjectFile(fields) }` and close the form only on success; on failure keep it open with `errorMsg = 'Project saved, but writing .caretaker/project.json failed: <error>'`.
  - Reset all new state in `startEdit`, `startCreate`, `cancelForm`.

- [ ] **Step 4: Run, expect PASS**; `pnpm -F webview-ui test`, `pnpm -F webview-ui build`, `pnpm -F @hyperwindmill/caretaker-cli test` all green.

- [ ] **Step 5: Manual check in the GUI** — `CARETAKER_HOME=/tmp/ct pnpm -F @hyperwindmill/caretaker-cli dev web`: new project on a repo with a `.caretaker/project.json` fills the fields; Import fills the URL; save with the box writes the file; edit the file by hand, reopen → differs notice → Reimport.

- [ ] **Step 6: Docs + changeset, then commit** — `feat(projects): import/sync .caretaker/project.json and origin from the project form`
