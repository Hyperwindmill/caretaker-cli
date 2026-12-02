# MCP Tool Policy + Tool Picker Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** MCP server tools follow the tri-state tool policy (off / allow / ask) for native agents, in every picker and at runtime, and the webview tool picker becomes a multi-column grid.

**Architecture:** One pure helper module (`agents/mcp_policy.ts`) owns the `mcp__<uuid>__…` naming rules and the read-time normalisation; `loadAgents`, `resolveAgentTools`, `pruneAgentMcpRefs` and `effectiveAgent` call it. The confirm gate learns wildcards. Pickers list a server's tools on demand through a new bridge pair served by both webview hosts; the webview picker is a new component with a pure state module.

**Tech Stack:** TypeScript (strict, ESM), Node test runner via tsx, React 19 (webview-ui, esbuild), Ink (TUI).

**Spec:** `docs/superpowers/specs/2026-12-02-mcp-tool-policy-design.md`

## Global Constraints

- MCP server entry = `mcp__<uuid>__<tool>` or `mcp__<uuid>__*`; `<uuid>` matches `[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}` (case-insensitive). Builtin namespaces (`mcp__[a-z]+__`) are never server entries.
- For one server, the wildcard and individual entries are exclusive; at runtime the wildcard wins.
- Native agents: `mcpServers` derived on save = displayed servers with ≥1 `allowedTools` entry, plus ids the picker did not display (passed through unchanged with their entries).
- External runners: `allowedTools`/`confirmTools` kept verbatim except server entries whose id is not in the saved `mcpServers`.
- Normalisation never writes; it runs in `loadAgents` on every agent.
- Code, comments, docs in English. Tests co-located `*.test.ts`. No new dependencies.
- Changeset required (minor). Commit per task, never amend.

## Review Focus

1. A server that is unreachable when the picker opens: the group shows the error and **All tools** stays usable; saving keeps existing per-tool entries of that server (they are displayed as configured, not dropped). → Task 5 test `fetch error keeps per-tool entries`.
2. A hand-edited agent with both `mcp__<id>__*` and individual entries: runtime grants all; the picker shows All tools set and per-tool cells disabled; saving drops the redundant individual entries. → Task 5 test `wildcard wins over individual entries`.
3. "Always" on a tool asked via a server wildcard stops asking for that tool only, not its siblings. → Task 2 test.
4. Bulk buttons with a filter active touch only visible, enabled cells. → Task 5 test `bulk applies to visible enabled cells`.
5. Deleting an MCP server removes its entries from every agent's `allowedTools`/`confirmTools`. → Task 3 test.

---

### Task 1: Policy helpers, normalisation on read, runtime filter

**Files:**
- Create: `packages/cli/src/agents/mcp_policy.ts`, `packages/cli/src/agents/mcp_policy.test.ts`
- Modify: `packages/cli/src/store/json.ts` (`loadAgents`), `packages/cli/src/harness/tools/resolve.ts` (MCP block + header comment)
- Test: `packages/cli/src/harness/tools/resolve.test.ts`

**Interfaces — Produces (all in `agents/mcp_policy.ts`):**
- `mcpServerOf(entry: string): string | null` — server id of a server entry, else null.
- `mcpWildcard(serverId: string): string` → `` `mcp__${serverId}__*` ``.
- `mcpToolAllowed(toolName: string, allowedTools: readonly string[]): boolean` — exact name or its server wildcard.
- `normalizeMcpPolicy(agent: AgentConfig): AgentConfig` — returns a new object; adds the wildcard for each `mcpServers` id with no server entry in `allowedTools` or `confirmTools`; returns the same content otherwise.
- `withoutServerEntries(list: readonly string[], keep: (serverId: string) => boolean): string[]` — drops server entries whose id fails `keep`; keeps every non-server entry.

- [ ] Step 1: tests in `mcp_policy.test.ts`: `mcpServerOf` returns the uuid for `mcp__<uuid>__x` and `mcp__<uuid>__*`, null for `mcp__task__*`, `read_file`; `normalizeMcpPolicy` adds `mcp__<a>__*` when agent has `mcpServers:[a]` and no entries, does not add when `allowedTools` has `mcp__<a>__foo`, does not add when only `confirmTools` has an `<a>` entry, does not mutate input; `mcpToolAllowed` true for exact and wildcard, false otherwise; `withoutServerEntries` keeps builtins.
- [ ] Step 2: run `pnpm -F @hyperwindmill/caretaker-cli exec tsx --test packages/cli/src/agents/mcp_policy.test.ts` → FAIL (module missing).
- [ ] Step 3: implement the module.
- [ ] Step 4: `loadAgents` maps through `normalizeMcpPolicy`.
- [ ] Step 5: resolve test: agent with `mcpServers:[id]`, `allowedTools:['mcp__<id>__a']`, adapter returning tools `a`,`b` → only `mcp__<id>__a`; with wildcard → both. Stub the adapter the way the existing resolve tests do (check `resolve.test.ts` for the pattern; if none exists, inject via an optional third parameter `listMcp = mcpToolsForServers`).
- [ ] Step 6: filter `mcpToolsForServers` output with `mcpToolAllowed(t.name, agent.allowedTools)`; update the header comment (MCP tools are no longer auto-appended).
- [ ] Step 7: run the two test files → PASS; commit `feat(cli): MCP server tools follow allowedTools`.

### Task 2: Confirm gate wildcards

**Files:** Modify `packages/cli/src/harness/confirm_gate.ts`; Test `confirm_gate.test.ts`.

- [ ] Step 1: tests: `new ConfirmGateState('openai', ['mcp__task__*'])` → `needsAsk('mcp__task__task_create') === true`, `needsAsk('read_file') === false`; after `remember('mcp__task__task_create','always')` that name is false and `mcp__task__task_delete` still true; exact-name behaviour unchanged.
- [ ] Step 2: run → FAIL.
- [ ] Step 3: native `needsAsk`: exact hit, or any `P*` entry with `name.startsWith(P)`, and name not in a new `granted` set; `remember('always')` deletes exact + adds to `granted`. Update header comment.
- [ ] Step 4: run → PASS; commit `fix(cli): confirm gate honours namespace wildcards`.

### Task 3: Server deletion cleanup and sub-agent inheritance

**Files:** Modify `packages/cli/src/mcp/server_manager.ts` (`pruneAgentMcpRefs`), `packages/cli/src/agents/dispatch.ts` (`effectiveAgent`); Tests `server_manager.test.ts`, `dispatch.test.ts`.

**Consumes:** `mcpServerOf`, `withoutServerEntries` (Task 1).

- [ ] Step 1: prune test: agent with `mcpServers:[a,b]`, `allowedTools:['read_file','mcp__<a>__*','mcp__<b>__x']`, `confirmTools:['mcp__<a>__*']`; prune `[a]` → `mcpServers:[b]`, `allowedTools:['read_file','mcp__<b>__x']`, `confirmTools:[]`.
- [ ] Step 2: dispatch tests (today's effective toolsets preserved):
  - child `allowedTools:['read_file']`, no servers; caller `allowedTools:['bash','mcp__<a>__*']`, `mcpServers:[a]` → effective `allowedTools` contains `read_file` and `mcp__<a>__*`, not `bash`; `mcpServers:[a]`.
  - child `allowedTools:['mcp__<b>__*']`, `mcpServers:[b]`; caller `allowedTools:['bash','mcp__<a>__*']`, `mcpServers:[a]` → `allowedTools` = `bash` + `mcp__<b>__*`, no `<a>` entry; `mcpServers:[b]`.
  - same split for `confirmTools`.
- [ ] Step 3: run → FAIL.
- [ ] Step 4: prune also applies `withoutServerEntries(…, id => !removed.has(id))` to both lists (count the agent as touched when any list changes). `effectiveAgent`: split each list into builtin part (`mcpServerOf(e) === null`) and server part; builtin part inherits when the child's builtin part is empty; server part and `mcpServers` come together from the child when the child has servers, else from the caller.
- [ ] Step 5: run → PASS; commit `feat(cli): MCP policy entries follow their servers on prune and dispatch`.

### Task 4: List a server's tools across the bridge; shared picker tool list

**Files:**
- Modify: `packages/cli/src/mcp/server_manager.ts` (add `listMcpServerTools`), `packages/cli/src/harness/tools/resolve.ts` or a new `harness/tools/picker.ts` exported from `harness/index.ts` (`pickerToolNames`), `packages/cli/src/cli/web/server.ts`, `packages/vscode-extension/src/sidebar.ts`, `packages/webview-ui/src/bridge.ts`
- Test: `packages/webview-ui/src/bridge.test.ts` (parse of the new view message), `harness/tools/picker.test.ts`

**Produces:**
- `listMcpServerTools(serverId: string): Promise<{ name: string; description?: string }[]>` — `getClient(id).listTools()`, remote names unprefixed; throws on failure.
- `pickerToolNames(tools: Tool[]): string[]` — the web server's current collapse logic (non-hidden, builtin namespaces → `mcp__<ns>__*`), moved here; used by both hosts.
- Bridge: `ViewToHost` `{ type: 'fetchMcpServerTools'; serverId: string }`; `HostToView` `{ type: 'mcpServerToolsFetched'; serverId: string; tools: { name: string; description?: string }[]; error?: string }`.

- [ ] Step 1: tests: `pickerToolNames` collapses `mcp__task__a`,`mcp__task__b` into `mcp__task__*`, drops hidden, keeps `read_file`; `parseViewToHost({type:'fetchMcpServerTools', serverId:'x'})` returns it, without `serverId` → null.
- [ ] Step 2: run → FAIL.
- [ ] Step 3: implement; both hosts answer `fetchMcpServerTools` with `mcpServerToolsFetched` (`tools: []`, `error: String(err)` on failure); VSCode `sendSettingsData` uses `pickerToolNames`.
- [ ] Step 4: run tests → PASS; `pnpm -F @hyperwindmill/caretaker-cli typecheck`, `pnpm -F caretaker-vscode build` → clean; commit `feat: list an MCP server's tools over the webview bridge`.

### Task 5: Webview tool picker

**Files:**
- Create: `packages/webview-ui/src/tool_policy.ts` + `tool_policy.test.ts` (pure state), `packages/webview-ui/src/ToolPolicyPicker.tsx` (component)
- Modify: `packages/webview-ui/src/AgentsTab.tsx`, `packages/webview-ui/src/styles.css`, `packages/webview-ui/src/App.tsx` (route `mcpServerToolsFetched` to the tab the same way `modelsFetched` reaches it)

**Interfaces — Produces (`tool_policy.ts`):**
- `type Mode = 'off' | 'allow' | 'ask'`; `type PolicyState = Record<string, Mode>` keyed by full entry name (`read_file`, `mcp__task__*`, `mcp__<id>__*`, `mcp__<id>__tool`).
- `stateFromAgent(allowed: string[], confirm: string[]): PolicyState` — every entry present; a server wildcard set means its individual entries are dropped from the state.
- `setMode(state, key, mode): PolicyState` — setting a server wildcard to non-off removes that server's individual keys.
- `bulkSet(state, keys: string[], mode): PolicyState` — the caller passes only visible, enabled keys.
- `toAgentFields(state, opts: { displayedServers: string[]; previous: { allowedTools: string[]; confirmTools: string[]; mcpServers: string[] } }): { allowedTools; confirmTools; mcpServers }` — rewrites builtin keys and displayed servers' entries from `state`; passes previous entries and ids of non-displayed servers through; `mcpServers` = displayed servers with any non-off key, plus passed-through ids.
- `externalRunnerFields(previous, mcpServers): { allowedTools; confirmTools }` — `withoutServerEntries` equivalent (local copy of the uuid regex, `// ponytail:` comment naming `agents/mcp_policy.ts` as the twin).

- [ ] Step 1: tests in `tool_policy.test.ts` for each function, including the Review Focus cases: `wildcard wins over individual entries`, `fetch error keeps per-tool entries` (a displayed server whose tool list is unknown keeps its per-tool keys because `toAgentFields` reads them from state, not from a fetched list), `bulk applies to visible enabled cells`, non-displayed server passes through, server with all off is unmounted.
- [ ] Step 2: run `pnpm -F webview-ui test` → FAIL.
- [ ] Step 3: implement `tool_policy.ts`.
- [ ] Step 4: `ToolPolicyPicker` props: `{ builtinTools: string[]; servers: { id; name; enabled }[]; state: PolicyState; onChange(s); serverTools: Record<string, { tools?: {name; description?}[]; error?: string; loading?: boolean }>; onExpandServer(id) }`. Layout per spec: filter + Off/Allow/Ask bulk bar; Builtin group; one group per enabled server (expanded when the agent has entries for it, else collapsed; expanding triggers `onExpandServer` once); grid `repeat(auto-fill, minmax(220px, 1fr))`; cell = mono name with `title` (full name + description) + segmented Off|Allow|Ask; whole-cell hover highlight; per-tool cells disabled while the wildcard is non-off; per-tool keys present in state but absent from the fetched list still render (so they can be switched off). Styles in `styles.css` using existing theme variables; the old `.chips-container-vertical` 200 px box is no longer used by this form.
- [ ] Step 5: `AgentsTab`: replace the two maps with one `PolicyState`; native agents render `ToolPolicyPicker` and no server checkbox list; external runners keep the checkbox list and save through `externalRunnerFields`; post `fetchMcpServerTools` on expand; keep results in `serverTools`.
- [ ] Step 6: `pnpm -F webview-ui test`, `pnpm -F webview-ui build` → clean; commit `feat(webview): tool picker grid with per-tool MCP policy`.

### Task 6: TUI MCP tools step

**Files:** Modify `packages/cli/src/tui/agents.tsx`.

- [ ] Step 1: native flavour: replace the `mcpServers` step with an `mcpTools` step rendering `ToolPicker` over synthetic `Tool`s: per enabled server, `mcp__<id>__*` (description `All tools — <server name>`) followed by `mcp__<id>__<tool>` entries from `listMcpServerTools` (loaded when the step opens; on error only the wildcard, description carries the error). Toggling the wildcard on removes that server's individual entries from `allowed`/`confirm`.
- [ ] Step 2: `finalize`: native → `mcpServers` from the same rule as the webview (displayed servers with an entry + passed-through ids); external runners keep the `mcpServers` step and drop server entries for unticked ids.
- [ ] Step 3: `pnpm -F @hyperwindmill/caretaker-cli typecheck` clean; manual run `CARETAKER_HOME=/tmp/ct pnpm -F @hyperwindmill/caretaker-cli dev` only if a server is configured there (otherwise note it as unverified); commit `feat(tui): per-tool MCP policy in the agent form`.

### Task 7: Docs, CLAUDE.md, changeset, full verification

**Files:** `website/guide/extending/mcp.md`, `website/guide/introduction/core-concepts.md`, `CLAUDE.md` (layer 2), `.changeset/<name>.md`.

- [ ] Step 1: docs per spec "Docs" section; CLAUDE.md layer 2: replace the "MCP tools are resolved per-run… never registered" bullet with the policy rule, normalisation, dispatch split, gate wildcards.
- [ ] Step 2: changeset `minor` for `@hyperwindmill/caretaker-cli` (fixed group carries the rest).
- [ ] Step 3: `pnpm -r typecheck` (or each package's), `pnpm test`, `pnpm -F website docs:build` → clean.
- [ ] Step 4: run the web GUI against an isolated `CARETAKER_HOME` with one stdio MCP server and check the picker in the browser pane (desktop width and ~375 px).
- [ ] Step 5: commit `docs: MCP tools follow the tool policy`.
