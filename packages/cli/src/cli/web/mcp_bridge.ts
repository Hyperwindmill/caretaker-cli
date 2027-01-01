// Exposes the built-in mcp__task__* / mcp__email__* tools as a streamable-HTTP
// MCP endpoint so claude-code agents can drive the task state machine (and send
// mail through a configured account). Token-guarded:
// the task heartbeat issues a per-run bearer token and revokes it after.
// Stateless MCP (no session): a fresh Server per request. The task tools
// are context-free (they take task_id as an argument), so no per-run
// injection is needed.
//
// The token also carries WHO the run belongs to: the email tools scope which
// accounts an agent may see (ServiceConfig.allowedAgents), and a claude-code
// agent has no other way to identify itself — it speaks MCP over HTTP, not the
// in-process ToolContext. Without this the whole per-agent boundary would be
// bypassed on exactly the surface that matters most, the autonomous task run.

import { randomBytes } from 'node:crypto';
import type { Hono } from 'hono';
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { buildBuiltinMcpServer, builtinMcpTools } from '../../mcp/builtin_server.js';
import { killInContainer } from '../../lib/docker.js';
import { makeRunCommandTool } from '../../mcp/run_command_tool.js';
import { pluginTools } from '../../plugins/extension_tools.js';
import type { Tool } from '../../harness/tools/index.js';
import type { SubAgentLimits } from '../../harness/tools/types.js';
import { loadAgents } from '../../store/json.js';
import { noteAnswer } from './served_answers.js';

type TokenInfo = {
  agentId: string;
  /** When set, a run_command tool bound to this container is served. */
  exec?: { container: string; workdir: string; running: Set<string> };
  /** Serve ONLY run_command (review runs: shell yes, task-state tools no). */
  execOnly?: boolean;
  /** Serve ONLY these builtin tools (full mcp__… names). Overrides exec. */
  only?: string[];
  /** Serve ONLY the plugins' tools, bound to this chat session. */
  pluginTools?: { server: string; sessionId: string };
  /** Serve ONLY these tools, bound to a chat session, as its last turn set them. */
  sessionTools?: { server: string; sessionId: string; tools: Tool[] };
};
/** token → token info (agent id, exec binding, exec-only mode). */
const activeTokens = new Map<string, TokenInfo>();

export function issueBridgeToken(
  agentId = '',
  opts: {
    exec?: { container: string; workdir: string };
    execOnly?: boolean;
    only?: string[];
  } = {},
): string {
  const token = randomBytes(24).toString('hex');
  activeTokens.set(token, {
    agentId,
    exec: opts.exec && { ...opts.exec, running: new Set() },
    execOnly: opts.execOnly,
    only: opts.only,
  });
  return token;
}

/** The token of a chat session for the plugins' tools. One for each session and
 *  kept: an ACP agent is given its servers once and lives across turns. */
export function pluginToolsToken(server: string, agentId: string, sessionId: string): string {
  for (const [token, info] of activeTokens) {
    if (info.pluginTools?.sessionId === sessionId && info.agentId === agentId) return token;
  }
  const token = randomBytes(24).toString('hex');
  activeTokens.set(token, { agentId, pluginTools: { server, sessionId } });
  return token;
}

/** Same life as the token above, one for each server of ours; the tools may
 *  change between two turns. */
export function sessionToolsToken(server: string, agentId: string, sessionId: string, tools: Tool[]): string {
  for (const [token, info] of activeTokens) {
    if (info.sessionTools?.server === server && info.sessionTools.sessionId === sessionId && info.agentId === agentId) {
      info.sessionTools.tools = tools;
      return token;
    }
  }
  const token = randomBytes(24).toString('hex');
  activeTokens.set(token, { agentId, sessionTools: { server, sessionId, tools } });
  return token;
}

/** The run is over: a command of its still going has nobody to answer to. */
export function revokeBridgeToken(token: string): void {
  const exec = activeTokens.get(token)?.exec;
  for (const tag of exec?.running ?? []) void killInContainer(exec!.container, tag);
  activeTokens.delete(token);
}

/** For the sub-agents of a run in a container: an ACP one may only use the shell
 *  this gives it (`run_command`), or none when there is no bridge. */
export function subAgentExec(exec: { container: string; workdir: string }, mode: 'unattended' | 'interactive' = 'unattended'): { limits: SubAgentLimits; close: () => void } {
  const token = bridgeUrl ? issueBridgeToken('', { exec, execOnly: true }) : undefined;
  return {
    limits: {
      acp: {
        mode,
        docker: exec,
        ...(bridgeUrl && token
          ? { extraMcpServers: { task: { type: 'http', url: bridgeUrl, headers: { Authorization: `Bearer ${token}` } } } }
          : {}),
      },
    },
    close: () => {
      if (token) revokeBridgeToken(token);
    },
  };
}

let bridgeUrl: string | null = null;
export function setTaskBridgeUrl(url: string): void {
  bridgeUrl = url;
}
export function getTaskBridgeUrl(): string | null {
  return bridgeUrl;
}

export function registerTaskBridge(app: Hono): void {
  app.post('/api/mcp/task', async (c) => {
    const auth = c.req.header('authorization') ?? '';
    const token = auth.replace(/^Bearer\s+/i, '');
    if (!token || !activeTokens.has(token)) return c.json({ error: 'unauthorized' }, 401);
    const body = await c.req.json().catch(() => null);
    // Resolve the run's agent so ctx.callerAgent is set for the tools that scope
    // by it. A token issued without an agent id (or pointing at a since-deleted
    // agent) leaves it unset, which the email tools treat as an unscoped caller.
    const tokenInfo = activeTokens.get(token)!;
    const agentId = tokenInfo.agentId;
    const callerAgent = agentId
      ? (await loadAgents().catch(() => [])).find((a) => a.id === agentId)
      : undefined;
    const extraTools = tokenInfo.exec ? [makeRunCommandTool(tokenInfo.exec)] : [];
    const tools = tokenInfo.pluginTools
      ? await pluginTools(tokenInfo.pluginTools.sessionId)
      : tokenInfo.sessionTools
      ? tokenInfo.sessionTools.tools
      : tokenInfo.only
      ? builtinMcpTools().filter((t) => tokenInfo.only!.includes(t.name))
      : tokenInfo.execOnly
        ? extraTools
        : [...builtinMcpTools(), ...extraTools];
    const server = buildBuiltinMcpServer(undefined, {
      callerAgent,
      tools,
      onAnswer: (name, args, text) => {
        const chat = tokenInfo.sessionTools ?? tokenInfo.pluginTools;
        if (chat) noteAnswer(chat.sessionId, `mcp__${chat.server}__${name}`, args, text);
      },
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // stateless
      enableJsonResponse: true, // plain JSON responses, no SSE needed
    });
    await server.connect(transport);
    const { incoming, outgoing } = c.env as { incoming: any; outgoing: any };
    await transport.handleRequest(incoming, outgoing, body);
    return RESPONSE_ALREADY_SENT as any;
  });
}
