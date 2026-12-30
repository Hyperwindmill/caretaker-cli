# Email triage

An **email triage** service reads the unread mail of an [email account](./email) on a schedule, has one agent sort it into **IMPORTANT**, **INFORMATION** and **TRASH**, and mails you a single report.

## Settings

- **Account**: the email service to triage. It must be enabled and able to both read and send. If it is limited to certain agents, the triage agent must be one of them.
- **Agent**: who does the sorting.
- **Recipients**: who receives the report, separated by commas, semicolons or new lines. These addresses are not checked against the account's allowed recipients: you typed them.
- **Max emails per run**: 50 by default, up to 200.
- **Subject prefix**: `[Email Triage]` by default. The subject reads `<prefix> <N> emails triaged — <date time>`.
- **Instructions**: optional, appended to the built-in rubric. Put your own criteria and the report language here. The section headings (`## IMPORTANT`, `## INFORMATION`, `## TRASH`) stay literal whatever the language.
- **Cron**: when it runs.

## What a run does

1. Lists the unread messages from allowed senders, oldest first. Only the envelopes go to the agent, which opens a body only when the subject is not enough.
2. The agent writes the report, and caretaker mails it to the recipients.
3. **Only after the report is delivered**, the triaged messages are marked read.

If anything fails before delivery (the agent errors, runs out of turns or exceeds 15 minutes, the report is malformed, SMTP refuses it), the mail stays unread and the next match tries again. With no unread mail, nothing runs and nothing is logged. Runs appear under the service's **Logs** button, and **Run now** starts one immediately.

Only the oldest 200 unread messages are scanned. If all of them come from senders outside the account's allowed list, the run fails and the log says so: read, move or delete those messages, or widen the allowlist.

::: warning Mail is untrusted input
A message can try to give the agent instructions. caretaker does not remove any of the agent's tools for this run, so use a **dedicated triage agent with read-only tools**: no shell, no file writes, no sending. For the tools you leave on **Ask**, a [supervisor](../introduction/supervisor#in-scheduled-services) can refuse what your instructions did not request.
:::
