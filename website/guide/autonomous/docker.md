# Docker isolation

Set a **Docker image** on a project and every cycle of its tasks (planning, development and review) runs inside a dedicated container, so dependencies and shell work stay out of your machine and the environment is the same every time. Docker must be installed where the web server runs. An agent's chats can run their commands in Docker too: see [Chats in Docker](#chats-in-docker).

## Image or Dockerfile

The field accepts either:

- a **pullable image**, such as `node:26` or `ghcr.io/org/img:tag`, or
- a **Dockerfile path**: any value starting with `.`, `/` or `\`. It is resolved against the project folder, built with its own folder as context into `caretaker-project-<project>:latest`, and rebuilt (from cache) whenever a task container is created.

A Dockerfile is the easiest way to get the right runtime, package manager and system libraries for one project.

## How the container is used

Each task gets its own container (`caretaker-task-<id>`). It mounts the task's worktree and the repository's git data at the **same absolute paths** as on the host and runs as **your user**, so the files it writes stay yours. The container is reused across cycles and removed when the task finishes, is discarded or is deleted.

caretaker uses the container only as an isolated shell. It overrides the image's entrypoint with a keep-alive, so even a product runtime image whose entrypoint starts services (apache, supervisord…) works: those services are never started.

- **Native agents**: `bash` runs through `docker exec`.
- **ACP agents**: the agent's own command execution is refused, and a `run_command` tool bound to the container replaces it. See [ACP agents](../providers/acp#in-autonomous-tasks).
- **Sub-agents** started with `invoke_agent` use the same container as the agent that called them.
- **Bootstrap and teardown commands** run inside the container too.

A command that runs out of time, or is running when you press Pause, is ended inside the container as well.

The per-cycle commit and the worktree management happen on the host, so `git` inside the container is optional. If your agents need it, install it in the image or with a bootstrap command.

The container has its own copy of the repository's `.git/hooks`: a hook installed there works in the container and never reaches your repository. caretaker's automatic commit and push skip the hooks that live in the worktree, such as husky's, and still run your own.

The container is not a complete sandbox. It shares the repository's git configuration with your computer, and the files an agent changed run on your computer if you run them there: review them first.

## Keep the web port out of the container's reach

The container has network access, and caretaker's web port has no password. An authenticating proxy in front of it protects only who goes through the proxy, so what matters is where the port itself listens:

| How caretaker runs | Can a task's container reach it directly? |
| --- | --- |
| `caretaker web` or the desktop app, on `127.0.0.1` (the default) | No |
| `docker-compose.web.yml` as it ships (port published on `127.0.0.1`, own network) | No |
| `caretaker web --host 0.0.0.0` | **Yes** |
| In Docker with the port published without `127.0.0.1:` | **Yes** |
| In Docker with a plain `docker run`, on Docker's default network | **Yes**, even with no port published |

In the last three cases go back to `127.0.0.1`, or put caretaker on a Docker network of its own (`docker network create`, then `--network`) together with its proxy. This was checked with Docker 29 on Linux; Docker Desktop handles host addresses differently and was not tried.

## Put the package manager in the image

Because the container runs as a non-root user, a global install such as `npm install -g pnpm` fails there with `EACCES`. Install the package manager in the image, and use bootstrap commands only for dependencies:

```dockerfile
FROM node:26
RUN npm install -g pnpm
```

```json
"bootstrapCommands": ["pnpm install --frozen-lockfile"]
```

## Chats in Docker

In the settings of an agent, **Chats in Docker** makes the commands of its conversations run in a container. It is off by default, and for now works with the agents caretaker runs itself (not ACP agents nor Claude Code), in the web GUI and the desktop app. In the terminal, in editors, in services and on Telegram an agent with it on is refused, rather than run on your computer. Autonomous tasks ignore it: their project decides.

- **Image**: that of the project the chat is in, when it has one, else the agent's: turning the switch on suggests `node:26`, which you can change. A name or a Dockerfile, as above; the agent's Dockerfile path starts from the agent's folder.
- **One container for each conversation**, made at its first command, which may wait for the image to download. It stops after 30 minutes without use and starts again with what was installed in it. It is removed with the conversation, when the conversation is archived, or after 7 days stopped. Another folder, another image or a changed Dockerfile make a new one. A [terminal](../introduction/terminal) opened beside the chat is inside it, and keeps it on.
- **It sees** the chat's folder and the agent's own, writable, and the chat's attachments, read-only. Not your home folder, your SSH keys, caretaker's data or its environment. A folder that holds your home or caretaker's data is refused.
- **Git**: commits and new branches work, under your name. The repository's settings are read-only and its hooks are a copy, so nothing written in the container is run by your own git; adding a remote or `git config` fails, and so does a push that needs a login. This covers a repository whose top folder is the chat's or the agent's: from a subfolder git finds no repository, and repositories further down are not protected.
- **In a worktree** ([a conversation in a worktree](../introduction/conversations#in-a-worktree)) it sees the worktree and the repository's `.git` instead of your folder, and the project's bootstrap and teardown commands run in it.
- **Network access** is on by default and can be turned off.

The [panel on the right](../introduction/conversations#the-panel-on-the-right) shows the image, where it comes from and whether the network is on. If Docker is missing, or the image does not start, the command fails and says why: it is never run on your computer instead.

Only commands move into the container, those of sub-agents included. File tools work on your computer, within the same two folders; `fetch`, email, MCP servers and plugins are not contained. Confirmations and the supervisor work as before. A server started in the container cannot be opened from your browser.

## Outside a task

The same isolation is available to a one-shot run: `caretaker run … --docker-container <name>` sends the agent's shell commands into a container that **you** created and keep running. caretaker neither starts nor removes it. Mount the working directory at the same absolute path as on the host, as a task's container does:

```bash
docker run -d --entrypoint sleep --user "$(id -u):$(id -g)" -v "$PWD:$PWD" -w "$PWD" --name my-box node:26-slim infinity
caretaker run "run the tests" --agent Dev --dir "$PWD" --unattended --docker-container my-box
```

A native agent's `bash` runs through `docker exec`. A Claude Code agent gets the same rewrite of its Bash tool and its file tools are limited to the working directory. With `--read-only` there is no shell to contain and the option changes nothing. ACP agents are refused: their shell goes through a bridge that only the web server has.

## On Windows

A Windows path cannot exist inside a Linux container, so `C:\Users\me\repo` is mounted at, and worked in as, `/c/Users/me/repo`. Files are the same on both sides; only the path differs, and an agent that passes an absolute Windows path to a shell command will not find it there. `git` inside the container does not work for a task's worktree on Windows (the worktree points at its repository by Windows path); the per-cycle commit happens on the host and is not affected. This mapping is written and tested as rules, and has **not been run on Windows by anyone yet**.

## Pitfalls

- **Untracked caches end up on the branch.** Every cycle commits everything that `.gitignore` does not exclude. A package manager that drops its store inside the worktree (pnpm can do this under a bind mount) will fill the task branch. Ignore it.
- **A stopped container is restarted for teardown.** After a reboot, task containers stay stopped. caretaker starts the container again before running teardown. If it cannot, teardown is skipped with a note on the task rather than run on the host, since the project asked for isolation.
