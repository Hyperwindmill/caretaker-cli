---
layout: home

hero:
  name: caretaker
  text: A home for your agents — terminal, web, desktop, VSCode.
  tagline: Yet another agent harness. Yes — but built the way I want one to be.
  image:
    src: /logo.png
    alt: caretaker
  actions:
    - theme: brand
      text: Get started
      link: /guide/introduction/getting-started
    - theme: alt
      text: Autonomous tasks
      link: /guide/autonomous/projects-and-tasks
    - theme: alt
      text: GitHub
      link: https://github.com/Hyperwindmill/caretaker-cli

features:
  - icon: 🔑
    title: Your keys, your agents
    details: Any OpenAI-compatible endpoint, or full agents like Claude and Codex over ACP. Named agents, each with its own model, prompt, folder and tools.
    link: /guide/providers/openai-compatible
    linkText: Providers
  - icon: 🔒
    title: Closed by default
    details: A new agent has no tools. You allow them one by one, and tools you mark "ask first" stop for your confirmation on every call.
    link: /guide/introduction/core-concepts
    linkText: Core concepts
  - icon: 🛠️
    title: Autonomous tasks
    details: Plan, develop and review in the background, each task on its own git worktree and branch, with an independent review before anything is done.
    link: /guide/autonomous/projects-and-tasks
    linkText: Projects & tasks
  - icon: 🧩
    title: Plugins & MCP
    details: Claude Code plugins, skills and slash commands, MCP servers, and sub-agents to delegate work to.
    link: /guide/extending/plugins
    linkText: Extending
  - icon: 🐳
    title: Docker isolation
    details: Run a project's task cycles in a container built from your own Dockerfile, so dependencies and shell work stay off your machine.
    link: /guide/autonomous/docker
    linkText: Docker isolation
  - icon: 🎙️
    title: Voice
    details: Dictate or talk hands-free, with transcription and voices that can run entirely inside caretaker.
    link: /guide/voice-desktop/voice
    linkText: Voice mode
  - icon: ⏰
    title: Services & scheduler
    details: Agents on a cron, a Telegram bot, email sending and reading, and a daily inbox triage mailed to you.
    link: /guide/autonomous/services
    linkText: Services
  - icon: 🔌
    title: Integrations
    details: A token-protected REST API with OpenAPI docs, remote orchestration — ready to use with Caretaker Platform — and the task tools inside Claude Code.
    link: /guide/integrations/api
    linkText: Integrations
---

<div class="home-shots">

## Talk to your agents

Every agent has its own conversations, rendered with tool calls, code and tables. The same chat runs in the terminal, the browser, the desktop app and VSCode.

![A conversation with the Developer agent](/screenshots/chat.png)

## Let them work on their own

Write an objective and a checklist. A planner proposes the approach, a developer works through it cycle after cycle on its own branch, and a reviewer checks the result before the task can finish. You follow along and step in whenever you want.

![A task with its checklist, plan, handoff and review](/screenshots/task.png)

<div class="home-callout">

### Already at home in Claude desktop? Bring the tasks with you.

The same plan, develop and review flow as a plugin for the Claude desktop app, with no caretaker to install: a task board that lives next to your sessions, runs each task on its own branch, and can take work from the same remote planner.

[Meet the task board →](/guide/integrations/tasks-board){.home-callout-link}

![The caretaker task board in the Claude desktop app](/screenshots/tasks-board.png)

</div>

</div>
