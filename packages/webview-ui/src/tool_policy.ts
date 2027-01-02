// Pure state behind the agent tool picker (ToolPolicyPicker).
//
// The picker holds one mode per entry: a builtin tool (`read_file`), a builtin
// namespace (`mcp__task__*`), an MCP server's wildcard (`mcp__<id>__*`) or one
// of its tools (`mcp__<id>__<tool>`). "off" is the same as absent. Saving maps
// the state back onto AgentConfig.allowedTools / confirmTools / mcpServers with
// the rules of docs/superpowers/specs/2026-12-02-mcp-tool-policy-design.md:
// a wildcard and individual entries are exclusive (the wildcard wins), a
// native agent mounts exactly the shown servers that have an entry, and
// servers the picker does not show pass through untouched.
//
// Server entries are recognised by prefix against known server ids, so this
// needs no copy of the CLI's id format (packages/cli/src/agents/mcp_policy.ts).

export type Mode = 'off' | 'allow' | 'ask';
export type PolicyState = Record<string, Mode>;

export interface AgentToolFields {
  allowedTools: string[];
  confirmTools: string[];
  mcpServers: string[];
}

export const isWildcard = (key: string): boolean => key.startsWith('mcp__') && key.endsWith('__*');

/** Prefix shared by every entry of a server (`mcp__<id>__`). */
export const serverPrefix = (serverId: string): string => `mcp__${serverId}__`;

/** The canvas tools' entry (packages/cli/src/canvas/tools.ts). */
export const CANVAS_POLICY = 'mcp__canvas__*';
/** The wake-ups' (packages/cli/src/cli/web/wakes.ts). */
export const WAKE_POLICY = 'mcp__wake__*';
/** To read the user's terminals (packages/cli/src/terminal/tools.ts). */
export const TERMINAL_POLICY = 'mcp__terminal__*';
/** Native agents only: the form of an external one leaves it alone. */
const WORKTREE_POLICY = 'mcp__worktree__*';

/** Tools of ours that only web chats have, whoever runs the agent. */
const CHAT_POLICIES = [CANVAS_POLICY, WAKE_POLICY, TERMINAL_POLICY];
const under = (entry: string, policy: string): boolean => entry.startsWith(policy.slice(0, -1));

function clearUnder(state: PolicyState, wildcard: string): PolicyState {
  const prefix = wildcard.slice(0, -1);
  return Object.fromEntries(
    Object.entries(state).filter(([k]) => k === wildcard || !k.startsWith(prefix)),
  );
}

export function stateFromAgent(
  allowedTools: readonly string[],
  confirmTools: readonly string[],
): PolicyState {
  // Individual entries of a builtin namespace (`mcp__email__email_read`, from
  // older saves or hand edits) stay individual: reading them as the namespace
  // would show more than the agent has and widen the grant on the next save.
  // The picker renders them as their own cells (extraBuiltinKeys).
  const asked = new Set(confirmTools);
  let state: PolicyState = {};
  for (const key of allowedTools) state[key] = asked.has(key) ? 'ask' : 'allow';
  for (const w of Object.keys(state).filter(isWildcard)) state = clearUnder(state, w);
  return state;
}

/** State keys under a builtin namespace that are not picker entries themselves
 *  (individual picks such as `mcp__email__email_read`): rendered and saved as is. */
export function extraBuiltinKeys(state: PolicyState, builtinTools: readonly string[]): string[] {
  const prefixes = builtinTools.filter(isWildcard).map((w) => w.slice(0, -1));
  return Object.keys(state).filter(
    (k) => !builtinTools.includes(k) && prefixes.some((p) => k.startsWith(p)),
  );
}

export function setMode(state: PolicyState, key: string, mode: Mode): PolicyState {
  let next: PolicyState = { ...state };
  if (mode === 'off') delete next[key];
  else next[key] = mode;
  if (mode !== 'off' && isWildcard(key)) next = clearUnder(next, key);
  return next;
}

/** Sets every key the caller passes (the visible, enabled cells). Wildcards
 *  are applied last, so one in the same batch still wins over its tools. */
export function bulkSet(state: PolicyState, keys: readonly string[], mode: Mode): PolicyState {
  const ordered = [...keys.filter((k) => !isWildcard(k)), ...keys.filter(isWildcard)];
  return ordered.reduce((s, k) => setMode(s, k, mode), state);
}

export function toAgentFields(
  state: PolicyState,
  opts: {
    builtinTools: readonly string[];
    displayedServers: readonly string[];
    previous: AgentToolFields;
  },
): AgentToolFields {
  const { builtinTools, displayedServers, previous } = opts;
  const known = [...new Set([...displayedServers, ...previous.mcpServers])];
  const serverOf = (k: string) => known.find((id) => k.startsWith(serverPrefix(id))) ?? null;
  const shown = new Set(displayedServers);
  const hidden = (e: string) => {
    // A plugin's tool, where it cannot be offered (VSCode) or while it is off.
    if (e.startsWith('ext__')) return !builtinTools.includes(e);
    // Those of web chats, in VSCode.
    const ofChats = [...CHAT_POLICIES, WORKTREE_POLICY].find((policy) => under(e, policy));
    if (ofChats) return !builtinTools.includes(ofChats);
    const id = serverOf(e);
    return id !== null && !shown.has(id);
  };

  const extras = new Set(extraBuiltinKeys(state, builtinTools));
  const on = Object.entries(state).filter(([k, m]) => {
    if (m === 'off') return false;
    if (builtinTools.includes(k) || extras.has(k)) return true;
    const id = serverOf(k);
    return id !== null && shown.has(id);
  });

  return {
    allowedTools: [...on.map(([k]) => k), ...previous.allowedTools.filter(hidden)],
    confirmTools: [
      ...on.filter(([, m]) => m === 'ask').map(([k]) => k),
      ...previous.confirmTools.filter(hidden),
    ],
    mcpServers: [
      ...displayedServers.filter((id) => on.some(([k]) => k.startsWith(serverPrefix(id)))),
      ...previous.mcpServers.filter((id) => !shown.has(id)),
    ],
  };
}

/** External runners keep their stored tool lists verbatim, minus the entries
 *  of servers they no longer mount — otherwise a server unticked here would
 *  come back as "All tools" if the agent later switched to a native provider. */
export function externalRunnerFields(
  previous: Pick<AgentToolFields, 'allowedTools' | 'confirmTools'>,
  mcpServers: readonly string[],
  allServerIds: readonly string[],
): Pick<AgentToolFields, 'allowedTools' | 'confirmTools'> {
  const mounted = new Set(mcpServers);
  const keep = (e: string) => {
    const id = allServerIds.find((s) => e.startsWith(serverPrefix(s)));
    return id === undefined || mounted.has(id);
  };
  return {
    allowedTools: previous.allowedTools.filter(keep),
    confirmTools: previous.confirmTools.filter(keep),
  };
}

/** What an external runner's tool lists decide: the tools of ours in web chats. */
export type ChatToolModes = Record<string, Mode>;

export const chatToolModes = (allowed: readonly string[], confirm: readonly string[]): ChatToolModes => {
  const state = stateFromAgent(allowed, confirm);
  return Object.fromEntries(CHAT_POLICIES.map((policy) => [policy, state[policy] ?? 'off']));
};

export function withChatTools<T extends Pick<AgentToolFields, 'allowedTools' | 'confirmTools'>>(fields: T, modes: ChatToolModes): T {
  const others = (list: string[]) => list.filter((e) => !CHAT_POLICIES.some((policy) => under(e, policy)));
  const on = CHAT_POLICIES.filter((policy) => (modes[policy] ?? 'off') !== 'off');
  return {
    ...fields,
    allowedTools: [...others(fields.allowedTools), ...on],
    confirmTools: [...others(fields.confirmTools), ...on.filter((policy) => modes[policy] === 'ask')],
  };
}
