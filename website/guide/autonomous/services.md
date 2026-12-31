# Services & scheduler

**Settings → Services** holds the work that runs on its own, without anyone in the chat:

| Type | What it does |
|---|---|
| **Heartbeat** | Runs an agent with a fixed prompt on a cron schedule. |
| **Telegram** | Lets you talk to an agent from Telegram. See [Telegram](./telegram). |
| **Email** | A mailbox the agents can send and read through. It never runs by itself. See [Email](./email). |
| **Email triage** | Sorts an inbox on a schedule and mails you a report. See [Email triage](./email-triage). |

![The Services settings tab](/screenshots/services.png)

::: tip Needs the web server
The scheduler lives in the web server: `caretaker web` or the desktop app. It never runs under the TUI or VSCode.
:::

## Heartbeat

A heartbeat has an agent, a standard 5-field cron expression (lists, ranges and steps work) and a prompt. At each match the agent runs once with that prompt. Nobody is there to confirm, so tool calls are approved automatically: give a heartbeat agent only the tools it should use unattended. A [supervisor](../introduction/supervisor#in-scheduled-services) can judge the tools set to **Ask** in your place.

Heartbeats are also how you read mail on a schedule: a prompt like *"read the new mail on the Work account and open a task for every order"* plus the email tools.

## Running and watching

Heartbeat and email triage services have a **Run now** button (▶). It starts a run immediately, even when the service is off, and opens the **Execution Console** on it. A run in progress, started by hand or by its cron, streams live at the top of the console and is replaced by its saved log when it ends. Past runs are kept as logs under `~/.caretaker/scheduler-logs/`.

## What else the scheduler does

Besides your services, the scheduler always advances [autonomous tasks](./projects-and-tasks) and, when [memory](../introduction/memory) is on, digests your conversations into memories that later chats can recall.
