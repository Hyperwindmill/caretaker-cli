# ACP agents that call MCP tools through a wrapper tool

Date: 2027-01-01. Task 1-34.

## Problem

Antigravity (ACP) does not call an MCP tool of a lazily loaded server by its
name. It calls its own tool `call_mcp_tool` with

```json
{ "ServerName": "caretaker-coordinator", "ToolName": "task_start", "Arguments": { "title": "…" }, "toolAction": "…", "toolSummary": "…" }
```

and the ACP `tool_call` carries `name`/`title` = `call_mcp_tool` or the text of
`toolSummary`. Everything in caretaker that recognises a call by its name
misses it:

- the view's cards (`taskCall` in `task_card.ts`, `canvasCall` in `canvas_state.ts`);
- the pre-approval of caretaker's own tools (`approved` in `server.ts`, built from
  `coordinatorTurn`, `ownToolsTurn`, `pluginTurn` as `mcp__<server>__<tool>`);
- `isMemoryCall` (`mcp/memory_server.ts`), so `memory_read` is asked or judged.

## Design

One rule, applied where the ACP runner reads a call: **a call whose `rawInput`
is an object with non-empty string `ServerName` and `ToolName` is the MCP call
`mcp__<ServerName>__<ToolName>` with `Arguments` as its arguments.** The shape
decides, not the name, because the name may be the summary. Ordinary tools do
not have those two PascalCase keys.

- `harness/acp_runner.ts`: a pure exported `unwrapMcpCall(rawInput)` →
  `{ name, args } | null`. `Arguments`: an object is used as is; a string that
  parses to a JSON object is parsed; anything else is `{}`.
- `tool_call`: name and args are the unwrapped ones when the helper matches.
- `tool_call_update`: the input may arrive late (`rawInput: {}` first). When it
  then matches, the stored part's **name** and args are replaced and
  `onToolCall` is emitted again under the same id.
- A map `toolCallId → { name, args }` of the calls unwrapped in this run.
  `onPermission` unwraps the request's own `rawInput`, else takes the map's
  entry for its id, else behaves as today. `isMemoryCall` is asked on the
  resolved name too, so the wrapped `memory_read` passes without a question.
- Calls that do not match are untouched: same name, same args, same permission
  path as before (claude-agent-acp, codex-acp, Gemini CLI). `acp_policy.ts` is
  not changed; `decidePermission` still gets the request as the agent sent it.

Sessions saved before the fix hold `name: call_mcp_tool` (or the summary) and
`args: { ServerName, ToolName, Arguments }`. The view gets the same rule as a
pure helper (`webview-ui/src/mcp_wrapper.ts`, `unwrappedTool(item)`), applied
first thing in `taskCall` and `canvasCall`. Duplicated in two lines rather than
shared across packages: webview-ui does not import the CLI's runtime.

## Not done

- The generic `ToolBlock` of an old saved call still shows `call_mcp_tool`.
- No change to the coordinator's tools, the policy, or other runners.

## Tests

- `acp_runner.test.ts`: wrapped call in `tool_call`; input late in
  `tool_call_update`; permission for `caretaker-coordinator` (name and
  `Arguments` reach `confirmTool`), by own `rawInput` and by id only; wrapped
  `memory_read` never reaches `confirmTool`; an ordinary call is unchanged.
- `task_card.test.ts`, `canvas_state.test.ts`: a saved wrapped item gives the card,
  running (title / name from `Arguments`) and finished.

## Afterwards

Tried with the real Antigravity 1.6.2, which differs from what is above: every
wrapped call has `kind: "execute"`, so the policy refused caretaker's own tools
in a chat that coordinates before the gate was asked. The policy now gets
`other` for a wrapped call. The rule moved to `harness/acp_calls.ts`
(`wrappedMcpCall`) and no longer looks at the input alone: the arguments of
another tool could have passed for a call of ours, which needs no confirmation.

Antigravity 1.3.0 (a saved conversation) also puts its own summary of the call
in the result, never the tool's answer, so no card was drawn: they are read from
the answer (`Task <id>: "<title>".`). Caretaker served the call, so the answer is
now taken from the bridge (`served_answers.ts`, `AcpRunExtras.ownAnswer`) by the
call's name and arguments. Calls saved before keep the summary and have no card.
