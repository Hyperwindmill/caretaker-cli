# Shared project file

A team working on the same repository usually wants the same caretaker setup: the same bootstrap and teardown, the same Docker image, the same review policy. Instead of everyone typing it into the project form, the repository can carry it in `.caretaker/project.json`:

```json
{
  "bootstrapCommands": ["pnpm install"],
  "teardownCommands": ["sh dev/worktree-env.sh --drop"],
  "dockerImage": "./docker/Dockerfile",
  "maxRunSeconds": 600,
  "reviewEnabled": true
}
```

Supported keys: `bootstrapCommands`, `teardownCommands`, `dockerImage`, `maxRunSeconds`, `planningEnabled`, `reviewEnabled`, `sddEnabled`. Agents, paths, the repository URL and tokens are personal or secret and never go in the file.

## Importing

When you register a project whose folder contains the file, the form fills those fields from it and says so. **Nothing runs until you save**, so you can read the commands first. Unknown keys (from a newer caretaker) are ignored. A file that is not valid is reported and nothing is imported.

When you edit a project and the file in the repository no longer matches it, for example because a colleague changed the bootstrap, the form says so and offers **Reimport**.

## Writing it back

Tick **Keep .caretaker/project.json in sync** on a project and every save of that project rewrites the file. Committing it is up to you. Leave the box unticked and your changes stay local, so personal tweaks never overwrite your colleagues' file.

- The file is written only into a git repository (it exists to be committed), so the box is not offered for a plain folder or a managed clone.
- Keys this version does not know are kept when the file is rewritten.
- Commit the file once it exists. An untracked copy makes caretaker's `git pull` fail as soon as a colleague pushes theirs.

## Importing the remote

Next to **Repository URL**, **Import** fills the field from the folder's `origin`, converting an SSH address to HTTPS and dropping any credentials embedded in the URL. Nothing is set until you click it. Note that saving a remote-backed project points the folder's `origin` at that URL, so a checkout cloned over SSH ends up with an HTTPS `origin`.

caretaker only reads the file in the project form. The scheduler always uses the project settings you saved.
