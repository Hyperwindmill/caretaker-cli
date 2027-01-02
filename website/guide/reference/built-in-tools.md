# Built-in tools

Every tool is off on a new agent until you turn it on in the tool picker, except where noted. File tools are confined to the working directory and the agent's folder (see [Core concepts](../introduction/core-concepts#a-soft-filesystem-jail)).

## Files

| Tool | What it does |
|---|---|
| `read_file` | Read a text file. |
| `write` | Create or overwrite a file; an existing file must have been read first, and not changed since. |
| `edit` / `multiedit` | Replace exact text, once or in several places. |
| `delete` | Remove one file or one empty directory. |
| `move` | Rename or move; never overwrites. |
| `glob` / `grep` | Find files by pattern, search their contents. |
| `read_document` | Read a PDF, Word or Excel file. |
| `read_image` | Look at an image. |
| `read_attachment` | Read a file attached to the conversation. |

## Shell and network

| Tool | What it does |
|---|---|
| `bash` | Run a shell command in the working directory (inside the task container when there is one). |
| `fetch` | Fetch a URL. |

## Agents and workspace

| Tool | What it does |
|---|---|
| `list_agents` / `invoke_agent` | Delegate to another agent, named or anonymous. See [Sub-agents](../extending/sub-agents). |
| `set_workspace` | Move the current chat into a project, or back to the agent's folder (web and desktop). |

## Canvas

| Group | Tools |
|---|---|
| `mcp__canvas__*` | `canvas_create`, `canvas_update`, `canvas_read`, `canvas_open`, `canvas_close`, `canvas_rename`: content shown beside the chat. `plan_create`, `plan_update`, `plan_discard`, `plan_set_phase`: a plan you approve, with the state of its phases. `checklist_create`, `checklist_update`, `checklist_set_item`: the steps of a work in progress. Web and desktop chats only. On for new agents. See [Canvas](../introduction/canvas). |

## Terminal

| Group | Tools |
|---|---|
| `mcp__terminal__*` | `terminal_list`, `terminal_read`: read the terminals you opened beside the chat, without typing in them. Web and desktop chats only. On for new agents. See [Terminal](../introduction/terminal). |

## Wake-ups and worktrees

| Group | Tools |
|---|---|
| `mcp__wake__*` | `wake_schedule`, `wake_cancel`: the conversation goes on by itself after some minutes (web and desktop chats only). Off for new agents. See [Wake-ups](../introduction/conversations#wake-ups). |
| `mcp__worktree__*` | `worktree_enter`, `worktree_leave`: the conversation moves into a git worktree of its own, and back to its folder (web and desktop chats only). Off for new agents. See [In a worktree](../introduction/conversations#in-a-worktree). |

## Tasks, email, memory

| Group | Tools |
|---|---|
| `mcp__task__*` | `task_create`, `task_get_state`, `task_update_checklist`, `task_update_checklist_item`, `task_update_details`, `task_add_message`, `task_complete`, `task_block`, `task_unblock`, `task_yield`, `task_activate`, `task_unpause`, `task_search`, `project_list`, `task_discard_worktree`, `task_archive`, `task_unarchive`, `task_delete`, `task_set_agent`, `task_submit_plan` |
| `mcp__email__*` | `email_list_accounts`, `email_send`, `email_fetch`, `email_read`. See [Email](../autonomous/email). |

## Added automatically

| Tool | When |
|---|---|
| `task_start`, `task_message`, `task_read`, `task_list`, `task_stop`, `task_propose_merge` | In a chat that [coordinates tasks](../autonomous/coordinating), for its project only. |
| `get_agent_context` | Always: the agent's own token usage and context-window percentage. Read-only. |
| `list_skills` / `read_skill` | When the agent has at least one active plugin. |
| `list_commands` / `invoke_command` | Same condition. |
| `mcp__memory__memory_read` | When [memory](../introduction/memory) is on: reads a recalled memory in full. |
| `mcp__<server>__<tool>` | One per tool of each MCP server configured on the agent. |
