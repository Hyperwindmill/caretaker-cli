# MCP tools in the tri-state tool policy + tool picker redesign

Date: 2026-12-02. Status: approved direction, design under review.

## Intent

Caretaker's tool policy is tri-state per tool (off / allow / ask first) and
"closed by default": the user sees and decides every capability an agent gets,
and the runtime honours exactly what the picker shows (CLAUDE.md layer 2).
MCP server tools break that rule today:

- ticking an MCP server on a native agent grants **all** its tools —
  `resolveAgentTools` pushes `mcpToolsForServers(agent.mcpServers)` without
  looking at `allowedTools`;
- no picker lists MCP tools, so they can be neither switched off nor set to
  "ask first" (`ConfirmGateState` prompts only for names in `confirmTools`).

Second, the web/desktop tool picker has outgrown its layout: a 200 px box with
its own scrollbar inside a form that scrolls too, the tool name on the far left
and its two checkboxes on the far right, no hover highlight — with ~20
builtins, it is hard to tell which row a checkbox belongs to. Adding MCP tools
to it would make that worse, so both changes ship together.

## Goals

1. Every MCP server tool is first-class in the tri-state policy, for native
   agents, in all three pickers (webview `AgentsTab` — web, desktop, VSCode —
   and the TUI agent form), enforced in `resolveAgentTools` and the confirm gate.
2. Per server, an **All tools** entry (`mcp__<serverId>__*`) that also covers
   tools the server adds later, as an alternative to per-tool picks.
3. Existing agents keep working unchanged (decided: normalisation on read, below).
4. The webview picker becomes usable: multi-column, name and state side by side,
   hover highlight, filter, one scrollbar.
5. Fix the pre-existing bug found on the way: `[!]` on a builtin namespace
   wildcard (`mcp__task__*`, `mcp__email__*`) never prompts, because
   `needsAsk` matches exact names only.

## Non-goals

- claude-code and ACP agents. They receive MCP servers through their own runner
  and Claude Code / the ACP agent applies its own permission model; caretaker's
  pickers are already hidden for external runners and stay so. The server list
  for those agents keeps working as today.
- Redesigning the TUI picker beyond adding MCP tools to it (Daniele: the TUI
  is fine).
- Per-tool overrides inside an **All tools** server (e.g. "all allowed except
  X off"). `allowedTools` cannot express "off" under a wildcard; the two modes
  are exclusive.

## Anti-goals

- A silent always-on path for any MCP tool on a configuration the user saved
  through a picker.
- Connecting to every configured MCP server just to open the agent form.

## Approaches considered (backward compatibility)

1. **Normalisation on read — chosen.** `loadAgents` adds `mcp__<id>__*` to
   `allowedTools`, in memory, for every id in `mcpServers` that has no
   `mcp__<id>__…` entry in `allowedTools` or `confirmTools`. Existing agents keep
   all their tools; every picker shows that state as **All tools: Allow**; the
   first save writes it explicitly. Costs: the rule is permanent, and a
   hand-written `agents.json` with a server and no tool entries still gets all
   its tools.
2. Clean break: existing agents silently lose their MCP tools until
   reconfigured. Rejected: a silent regression (no error, the tools just vanish).
3. One-shot persisted migration with a marker field. Rejected: more code and a
   marker field forever, for the same visible result as 1.

## Design

### Names and stored state

No new fields. MCP server ids are UUIDs, so `mcp__<uuid>__<tool>` and
`mcp__<uuid>__*` never collide with the builtin namespaces (`mcp__[a-z]+__`).
For a native agent:

- `allowedTools` holds `mcp__<id>__*` (All tools) **or** individual
  `mcp__<id>__<tool>` names — never both for one server (the pickers enforce it;
  if a hand-edited file has both, the wildcard wins at runtime).
- `confirmTools` holds the same names for "ask first" (a subset of `allowedTools`,
  as today).
- `mcpServers` is **derived on save** in every picker: exactly the servers with
  at least one entry in `allowedTools`. A server with everything off is not
  mounted. This makes "mounted with zero tools" unsavable from a picker, so the
  normalisation rule can never override a user's choice.
- **Servers the picker does not show** (disabled servers, ids no longer in
  `mcp.json`) — *builder call*: a picker rewrites only the entries of the servers
  it displays. Entries and `mcpServers` ids of every other server pass through a
  save unchanged, so editing an agent never unmounts a server that is merely
  disabled. (Deleted servers are already cleaned by `pruneAgentMcpRefs`.)
- External-runner agents: `mcpServers` stays a plain checkbox list as today;
  their `allowedTools`/`confirmTools` are preserved verbatim, as today, **except**
  that server entries whose id is no longer in the saved `mcpServers` are
  dropped (*builder call*): normalisation runs on every agent, since
  `loadAgents` cannot see provider types, and without this a server unticked on
  a claude-code agent would come back as "All tools: Allow" if the agent were
  later switched to a native provider.

### Runtime

- `loadAgents` (`store/json.ts`) applies the normalisation (approach 1) to every
  returned agent, without writing. Pure helper, unit-tested. Read-modify-write
  callers (`pruneAgentMcpRefs`, managed-agent sync) persist the normalised form,
  which is fine — it only makes the current behaviour explicit.
- `resolveAgentTools`: an MCP tool returned by `mcpToolsForServers` is kept iff
  `allowedTools` contains its exact name or `mcp__<id>__*`.
- `ConfirmGateState.needsAsk(name)` (native mode): true iff `confirmSet` has
  `name`, or has a wildcard `P*` with `name.startsWith(P)`, and the name was not
  granted "always" in this controller. `remember(name, 'always')` deletes the
  exact name and records it as granted (so a wildcard stops asking for that tool
  only). This also fixes goal 5.
- `pruneAgentMcpRefs` (server deletion, plugin cascade) also drops every
  `mcp__<id>__…` entry from `allowedTools` and `confirmTools`.
- **Sub-agent dispatch** (`effectiveAgent`, `agents/dispatch.ts`) — *builder
  call, needed for goal 3*. Today each array is inherited independently when the
  child's is empty, which under the new rules would silently change two existing
  setups (a child with its own builtins inheriting the caller's servers would
  lose their tools; a plugin-managed child with `allowedTools: []` and its own
  servers would gain a normalised `mcp__<id>__*` and stop inheriting the
  caller's builtins). So `allowedTools` and `confirmTools` are split into a
  **builtin part** and a **server part** (entries matching
  `mcp__<uuid>__…`, one shared helper). The builtin part inherits from the
  caller when the child's builtin part is empty (today's rule, MCP entries
  ignored). The server part travels **with `mcpServers`**: when the child
  inherits the caller's servers it also inherits the caller's server entries;
  otherwise it keeps its own. This reproduces today's effective toolsets exactly.

### Listing an MCP server's tools in a picker

The tool list is remote and can change, so it is fetched on demand, never at
settings load:

- Bridge pair `fetchMcpServerTools { serverId }` →
  `mcpServerToolsFetched { serverId, tools: { name, description }[], error? }`
  (`name` is the remote name, unprefixed). Served by both webview hosts — the
  web server and the VSCode sidebar — through the existing client pool
  (`getClient(id).listTools()`), with the error message on failure. The CLI's
  public `./mcp` export does not expose `getClient` today, so a small
  `listMcpServerTools(id)` helper is added there for the VSCode host.
- The VSCode host builds `availableTools` without collapsing builtin namespaces
  into `mcp__<ns>__*` (the web host does); it gets the same collapse, so both
  hosts feed the picker the same list.
- TUI calls the same pool directly.

### Webview picker (`AgentsTab.tsx`, native agents)

One **Tools** section replacing the current "Exposed Tools" box and, for native
agents, the "Mounted MCP Servers" checkbox list:

- **Top bar**: a filter input (substring, case-insensitive, on the displayed
  name) and three bulk buttons — *Off / Allow / Ask* — that set every **visible,
  enabled** cell (builtin cells and MCP **All tools** cells included; cells
  disabled by an active All tools are skipped).
- **Groups**, in order: *Builtin* (today's `availableTools`, builtin namespace
  wildcards included as single cells), then one group per **enabled** configured
  MCP server, labelled with the server name.
- **Grid**: `repeat(auto-fill, minmax(~220px, 1fr))` — one column in the narrow
  VSCode sidebar, three or four on desktop. Each cell: the tool name (mono,
  ellipsis, full name + description in `title`) and, right next to it, a
  three-segment control **Off | Allow | Ask**. Hover highlights the whole cell;
  a cell that is on reads at full contrast, off reads muted.
- **MCP group**: first cell **All tools** (the wildcard, visually accented).
  Below it the server's tools, fetched when the group is first expanded. Groups
  of servers the agent already uses start expanded; others start collapsed (one
  header row, nothing fetched). While All tools is not Off, the per-tool cells
  are disabled (shown, not editable); switching All tools on clears the per-tool
  entries of that server. A fetch error shows inline in the group; All tools
  stays usable.
- **One scrollbar**: the 200 px `max-height` box goes away; the list is part of
  the form body, which already scrolls.
- State stays as two maps (`selectedTools`, `confirmTools`) keyed by full tool
  name; the segmented control maps Off/Allow/Ask onto them. Save derives
  `allowedTools`, `confirmTools` and `mcpServers` as above.
- `MessageList`-style memo concerns do not apply (settings form, small lists).

External-runner agents keep today's form (tool picker hidden, MCP server
checkboxes shown).

### TUI picker (`tui/agents.tsx`, native agents)

The `mcpServers` step for native agents becomes an MCP tools step reusing
`ToolPicker`: for each enabled server, an `All tools — <server name>` entry
(`mcp__<id>__*`) followed by that server's tools (fetched when the step opens;
an unreachable server shows only its All tools entry plus the error). Same
exclusivity rule and same `mcpServers` derivation on save. External runners keep
the current server step.

### Docs

- `website/guide/extending/mcp.md` and `website/guide/introduction/core-concepts.md`:
  replace "all or nothing" with the per-tool policy, the All tools entry, the
  compatibility rule, and the external-runner exception.
- CLAUDE.md layer 2: MCP tools follow `allowedTools`/`confirmTools`; the
  normalisation rule; wildcard support in the confirm gate.
- One changeset (minor).

## Left to the builder

- Exact CSS values (cell min width, colours from the existing theme variables),
  icon for expand/collapse, empty-filter message.
- Splitting the picker into its own component file if `AgentsTab.tsx` grows too
  much.
- Test layout: pure helpers (normalisation, gate wildcard, picker save
  derivation) get unit tests; UI is checked by running the web GUI.
