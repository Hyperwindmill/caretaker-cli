// Which MCP tool an ACP agent's call is. Most agents say it in the call's name
// (`mcp__<server>__<tool>`). Antigravity reaches MCP tools through a tool of its
// own, and its versions differ: the newer ones name the server and the tool in
// the input, older ones in the title. Caretaker recognises its own tools by the
// result, and lets them through without a question: so nothing that another
// tool's arguments say may pass for one of them.

export interface AnnouncedCall {
  name?: string | null;
  title?: string | null;
  rawInput?: unknown;
}

export interface McpCall {
  /** `mcp__<server>__<tool>`, as the other agents write it. */
  name: string;
  args: unknown;
}

const WRAPPER = 'call_mcp_tool';
/** What the wrapper's input may hold: another key means another tool. */
const WRAPPER_KEYS = new Set(['ServerName', 'ToolName', 'Arguments', 'toolAction', 'toolSummary']);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function argumentsOf(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  return isObject(value) ? value : {};
}

/** The MCP tool behind a wrapped call, or null for any other call, which keeps
 *  its name. `servers`: the MCP servers the session was given, by name. */
export function wrappedMcpCall(call: AnnouncedCall, servers: readonly string[]): McpCall | null {
  const input = call.rawInput;
  if (!isObject(input)) return null;
  const { ServerName: server, ToolName: tool } = input;
  if (typeof server === 'string' && server && typeof tool === 'string' && tool) {
    // An agent that gives no name may put the call's summary in the title, but
    // not the name of an MCP tool, whose own arguments these would be.
    const wrapper =
      call.name === WRAPPER ||
      (!call.name && !/^mcp_/.test(call.title ?? '') && Object.keys(input).every((k) => WRAPPER_KEYS.has(k)));
    return wrapper ? { name: `mcp__${server}__${tool}`, args: argumentsOf(input.Arguments) } : null;
  }
  // `<server>_<tool>` as the title, the real arguments under `arguments`.
  if (!isObject(input.arguments)) return null;
  const title = call.name && call.name !== WRAPPER ? call.name : (call.title ?? '');
  const named = servers.filter((s) => title.startsWith(`${s}_`));
  // Two servers could be meant: then it is nobody's.
  if (named.length !== 1) return null;
  const rest = title.slice(named[0]!.length + 1);
  return /^[\w-]+$/.test(rest) ? { name: `mcp__${named[0]}__${rest}`, args: input.arguments } : null;
}
