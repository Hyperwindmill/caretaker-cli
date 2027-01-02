---
layout: home

hero:
  name: caretaker
  text: Hand your agents a task, not just a prompt.
  tagline: caretaker plans it, works on it in its own git branch and has it reviewed before calling it done, with the models you choose.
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
    details: OpenAI, Anthropic, Grok, Gemini, OpenRouter, any compatible or local server, or full agents like Claude and Codex over ACP. Named agents, each with its own model, prompt, folder and tools.
    link: /guide/providers/openai-compatible
    linkText: Providers
  - icon: 🔒
    title: Closed by default
    details: A new agent can read files and your terminals and write canvases, nothing more. You allow its other tools one by one, and those set to "Ask" stop for your confirmation, or for a second model's that knows what you asked for.
    link: /guide/introduction/supervisor
    linkText: Supervisor
  - icon: 🛠️
    title: Autonomous tasks
    details: Plan, develop and review in the background, each task on its own git worktree and branch, with an independent review before anything is done.
    link: /guide/autonomous/projects-and-tasks
    linkText: Projects & tasks
  - icon: 🖼️
    title: Canvas
    details: Plans, reports and small interactive pages the agent writes beside the chat. Keep the ones you like and reuse them as models.
    link: /guide/introduction/canvas
    linkText: Canvas
  - icon: 🧩
    title: Plugins & MCP
    details: Claude Code plugins, skills and slash commands, MCP servers, sub-agents to delegate work to, and extensions of caretaker's own interface.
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
    details: A token-protected REST API with OpenAPI docs, remote orchestration — ready to use with Caretaker Platform — your agents inside Zed and JetBrains IDEs, and the task tools inside Claude Code.
    link: /guide/integrations/api
    linkText: Integrations
---

<div class="home-shots">

## Talk to your agents

Conversations are grouped by project, whatever agent they are with, and a search finds what was said in them. Leave one while the agent works and it goes on: the list shows who is still working, who has finished and who waits for you, and a notification can tell you.

![A conversation with the Developer agent, beside the list of projects, tasks and chats](/screenshots/chat.png)

[How conversations work →](/guide/introduction/conversations)

## See the work, not a wall of text

Ask for a plan, a report or a comparison and the agent writes it as a page beside the chat, and keeps it up to date as you talk.

![A release plan in a canvas beside the chat](/screenshots/canvas.png)

## Approve only what matters

Turn the supervisor on and a second model lets run what is clearly part of your request. The rest comes to you, with the reason of the doubt.

![The supervisor let the tests run and leaves a push to the user](/screenshots/supervisor.png)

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
