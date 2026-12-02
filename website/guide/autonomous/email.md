# Email

An **email** service (in **Settings → Services**) is one mailbox your agents can use: IMAP to read, SMTP to send. Each half is optional. Leave the SMTP host empty and the account cannot send; leave the IMAP host empty and it cannot be read. The From address and the SMTP username and password default to the IMAP ones, so an ordinary mailbox needs little more than a host and a port. Passwords are stored encrypted. Gmail and Outlook want an **app password**, not your account password.

## Tools

Turn on the `mcp__email__*` tools for an agent:

- `email_list_accounts`: the accounts it may use, with From address, whether each can send or be read, and the allowlists. Never a password.
- `email_send`: send through a named account. `body` is the plain-text version and is always required. For formatted mail the agent writes markdown and sets `markdown: true`, or passes its own `html`; both versions are sent and the recipient's mail client picks. No attachments.
- `email_fetch`: the oldest unread messages, marked read once delivered, so the next run does not see them again. HTML mail is converted to text; bodies may be truncated; attachments are listed by name only.
- `email_read`: one message by its UID, without marking it read.

## Three boundaries

Each account has three lists, all enforced by caretaker and none of them depending on the agent behaving:

- **Agents allowed to use this account.** An account scoped to other agents is invisible: not listed, and naming it reads as "unknown account".
- **Allowed recipients.** Comma-separated patterns such as `*@example.com`, `boss@corp.com` or `*`, checked on every To/Cc/Bcc address before any connection is opened.
- **Allowed senders.** The same patterns for incoming mail. Messages from anyone else are never shown to the agent and stay unread for you.

**An empty list allows everything**, in all three cases. Fill them in before leaving an account to unattended work. Limits such as 50 messages per fetch and 8000 characters of body are enforced by the tool, not requested in the prompt.

## Reading mail on a schedule

There is no email poller. Use a [heartbeat](./services#heartbeat) with the cron you want and a prompt that calls `email_fetch`. The per-run limit and an optional subject filter are tool arguments. Two treatments of one mailbox (invoices and support, say) are two heartbeats. Whether a message was handled is simply its read flag on the server, shared with your own mail client.

## Where it works

The email tools work for native agents through the tool picker, and they are also served by `caretaker-cli mcp` and by the bridge that autonomous tasks give external agents, so a task can mail you a report. The read-only planning phase may read mail but never send it.

`docker-compose.mail.yml` in the repository starts a local GreenMail server (SMTP on `127.0.0.1:3025`, IMAP on `3143`, no authentication) to try everything without a real mailbox.
