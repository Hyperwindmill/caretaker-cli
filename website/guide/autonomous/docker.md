# Docker isolation

Set a **Docker image** on a project and every cycle of its tasks (planning, development and review) runs inside a dedicated container, so dependencies and shell work stay out of your machine and the environment is the same every time. Docker must be installed where the web server runs.

## Image or Dockerfile

The field accepts either:

- a **pullable image**, such as `node:24` or `ghcr.io/org/img:tag`, or
- a **Dockerfile path**: any value starting with `.`, `/` or `\`. It is resolved against the project folder, built with its own folder as context into `caretaker-project-<project>:latest`, and rebuilt (from cache) whenever a task container is created.

A Dockerfile is the easiest way to get the right runtime, package manager and system libraries for one project.

## How the container is used

Each task gets its own container (`caretaker-task-<id>`). It mounts the task's worktree and the repository's git data at the **same absolute paths** as on the host and runs as **your user**, so the files it writes stay yours. The container is reused across cycles and removed when the task finishes, is discarded or is deleted.

caretaker uses the container only as an isolated shell. It overrides the image's entrypoint with a keep-alive, so even a product runtime image whose entrypoint starts services (apache, supervisord…) works: those services are never started.

- **Native agents**: `bash` runs through `docker exec`.
- **ACP agents**: the agent's own command execution is refused, and a `run_command` tool bound to the container replaces it. See [ACP agents](../providers/acp#in-autonomous-tasks).
- **Bootstrap and teardown commands** run inside the container too.

The per-cycle commit and the worktree management happen on the host, so `git` inside the container is optional. If your agents need it, install it in the image or with a bootstrap command.

## Put the package manager in the image

Because the container runs as a non-root user, a global install such as `npm install -g pnpm` fails with `EACCES`. Install the package manager in the image, and use bootstrap commands only for dependencies:

```dockerfile
FROM node:24
RUN corepack enable pnpm
```

```json
"bootstrapCommands": ["pnpm install --frozen-lockfile"]
```

## Pitfalls

- **Untracked caches end up on the branch.** Every cycle commits everything that `.gitignore` does not exclude. A package manager that drops its store inside the worktree (pnpm can do this under a bind mount) will fill the task branch. Ignore it.
- **A stopped container is restarted for teardown.** After a reboot, task containers stay stopped. caretaker starts the container again before running teardown. If it cannot, teardown is skipped with a note on the task rather than run on the host, since the project asked for isolation.
