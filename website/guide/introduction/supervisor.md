# Supervisor

An agent stops for your confirmation at every tool you set to **Ask**. With the supervisor on, a second model answers in your place: what is clearly part of what you asked runs, and for anything else you get the usual card, with the reason of the doubt. It is available in the chat of the web and desktop app, in [Zed and JetBrains](#in-zed-and-jetbrains), in [autonomous tasks](#in-autonomous-tasks) and in [scheduled services](#in-scheduled-services), where nobody is there for a card and the doubt is a no. Chats, tasks and services are turned on apart, and all are off until you do.

::: warning It is not a guarantee
The supervisor is a model and can make mistakes, more so a small one. It saves you clicks on ordinary work; it is not a security barrier. Keep on **Ask me** an agent that can do damage you could not repair.
:::

![The supervisor let the tests run and leaves a push to the user, with the reason](/screenshots/supervisor.png)

## Turning it on

The menu next to the message box says who answers for the current agent: **Ask me** or **Supervisor**. The choice is saved for that agent, in every conversation, and counts at once, even while the agent is working.

A light next to the menu says whether the supervisor can answer now:

| Light | Meaning |
|---|---|
| Grey, blinking: *Warming up* | Its program is starting. A confirmation that comes now waits for it. |
| Green | Ready. |
| Blue: *Checking* | It is judging a request. |
| Yellow: *Not answering* | It did not start, or did not answer last time; hold the pointer on it for the reason. Confirmations come to you, and it tries again at the next one. |
| Empty | Closed because nobody needed it for ten minutes. It starts again with your next message. |

Only an ACP agent has to warm up. A supervisor on any other provider goes straight to green.

In **Settings → Supervisor** you set what holds for every agent:

- whether it is on, in chats, in autonomous tasks and in scheduled services, for the agents that have no choice of their own;
- **who supervises**: the agent's own model, which judges with an empty context and its own instructions as supervisor, or an agent you choose, which judges with its model and its instructions but never with its tools;
- **your rules**, in your words: "pushing to work branches is always fine", "never touch the infra folder without asking me". They count as permissions and limits given by you.

An agent's settings can have all these choices of their own, except the rules.

## What it decides

Only calls that would show you a card go to the supervisor, those of sub-agents included. Tools on **Allow** run as before and tools on **Off** stay unavailable. The supervisor can only let a call run or leave it to you: it never refuses in your place, and its yes counts for that call only.

It sees your messages, your rules, the agent's instructions, the calls made so far, and the call it has to judge. caretaker also tells it where it is: a chat, a chat that coordinates, an autonomous task and its role, a scheduled service; and, in a git repository, which branch is checked out at that moment and whether the folder is a worktree of that task or conversation. It does not see what the agent says, nor what the tools answered, so a web page or a file cannot talk it into something. For older parts of a long conversation it has one tool, which reads and searches that same list.

When it cannot decide (no answer within 30 seconds, or 60 for an ACP agent, an answer that cannot be read, a request too long to show in full, a provider that fails) you get the card, and the card says why.

A call it approved carries a **Supervisor** mark in the conversation: open the call to read the reason. The mark is saved with the conversation.

Every judgement is one more request to the model, and the agent waits for it.

## In autonomous tasks

Without a supervisor, a task runs its *Ask* tools on its own. Turn it on **in autonomous tasks**, for every agent or for one, and those calls are judged in every cycle: planning, development and review, sub-agents included.

- **What counts as your permission**: the task's title and objective, the messages you write in the task, and your rules. Plans and notes written by agents do not count. Of a task started by a [chat that coordinates](../autonomous/coordinating), the title and objective do not either: the agent wrote them.
- **A git commit is always fine**, with the `git add` that prepares it, even if nobody asked for it: the work is on the task's own branch, and caretaker tells the supervisor which one. Commands that only look at the repository, such as `git status`, are fine next to it. The rest of a longer command is judged as usual: a push first of all, moving to another branch, a commit in another folder. To let agents push their branch too, say so in your rules: "pushing is fine when the branch is not main".
- **The doubt is a no.** What it does not approve does not run, and neither does a call it could not judge (no answer, an answer that cannot be read, a provider that fails). The agent gets the reason and goes on without that call, or blocks the task and asks you.
- **You see what was refused.** A cycle with refusals leaves the list in the task, with the reasons. To allow something, write it there in a message: the supervisor reads it from the next cycle.
- **It cannot go round in circles.** After 3 refusals in a row, or 10 in one cycle, the cycle ends and the task is blocked. Allow what is needed, then unblock it.

The tools a cycle uses to keep its own task (notes, checklist, plan, completion) are never judged. Creating a task or rewriting an objective always is, even when it is on *Allow*, because objectives count as your words. The time spent judging is not taken from the cycle's time budget.

An [ACP agent](../providers/acp) in a supervised task or service is put in a session mode where it asks, `read-only` or `default`, instead of answering itself. What it still does not ask about, for example because its own settings allow it, is not judged. Agents that cannot be written to while they work, unlike Claude and Codex, are not told the reason until the next cycle.

## In scheduled services

[Heartbeats](../autonomous/services), [Telegram](../autonomous/telegram) and [email triage](../autonomous/email-triage) run their *Ask* tools on their own too, unless you turn the supervisor on **in scheduled services**, for every agent or for one. Then, as in tasks, the doubt is a no, and so is a missing answer. What differs is whose words count as your permission, besides your rules:

| Service | Your permission |
|---|---|
| Heartbeat | The prompt of the service. |
| Email triage | The instructions of the service. **Never the mail**: senders, subjects and bodies are written by strangers, and the supervisor is not even shown them as messages. |
| Telegram | What you write in the chat. You are whoever is in **Allowed Chat IDs**: the ID of your private chat with the bot is your own ID, so in a group your messages count and those of the others do not. Forwarded messages never count. With no allowed IDs, nobody's do. |

- **On Telegram you can answer.** What was not run is listed in the chat with the reason. Write that it is fine and ask again: the supervisor sees the refused call and your answer.
- **Elsewhere the list is in the log** of the run. To allow a call, say so in the instructions of the service or in your rules.
- After 3 refusals in a row, or 10 in a run, everything else that needs a confirmation is refused without asking, and the agent can only finish. A heartbeat is then logged as failed. A triage still sends its report.
- Reading the mailbox it triages is never judged. Creating a task or rewriting an objective always is, even on *Allow*.

## In Zed and JetBrains

An editor connected with [`caretaker acp`](../integrations/zed) shows the same choice, **Ask me** or **Supervisor**, among the options of the conversation. A new conversation starts as the agent does in the chat; what you choose in the editor holds for that conversation only and changes nothing in caretaker. The doubt is written on the editor's own confirmation, and the reason of an approval on the finished call. There is no light: who supervises and your rules are set in caretaker, as above.

## With ACP agents and Claude

The supervisor answers the permission requests of an [ACP agent](../providers/acp) too.

An ACP agent can also **be** the supervisor, for example Claude with your subscription, for itself or for agents on other providers. Its program takes a few seconds to start, so caretaker keeps one ready while you use the chat, with an empty conversation. It answers one question and is replaced, so no judgement weighs on the next. The price is one more program in memory until the chat has been quiet for ten minutes.

- **The model**: write it in the *model* field of the agent that supervises, with the name the ACP agent gives it, such as `haiku` or `sonnet` for Claude. A name it does not have is ignored, and the agent uses its default.
- **Its tools**: Claude supervises with none. Other agents, such as Codex, cannot have theirs taken away: caretaker refuses every permission they ask for and starts them in an empty folder, and if they reach for a tool anyway the answer does not count and you get the card. For this reason Claude is the better choice.
- Claude's own settings files, hooks and `CLAUDE.md` are not read when it supervises. If you sign in through an `env` or `apiKeyHelper` entry in Claude's `settings.json`, set the same variables in the provider's environment instead.

Sign in with an ordinary chat first: a supervisor never starts a login.

Claude has an automatic mode of its own, `auto`, where Claude decides and asks nobody. You choose one or the other: with caretaker's supervisor on, an agent that would start in `auto` is put in `default`, so that it asks; with it off, it keeps its own mode. A session mode you chose yourself, other than `auto`, is not changed.

The deprecated Claude Code provider cannot be supervised, because it never asks caretaker.

## Where it does not work

The VSCode sidebar and the terminal interface always ask you.
