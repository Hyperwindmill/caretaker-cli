// How a chat turn gets the canvas tools. The agent's own policy decides (Off,
// Allow, Ask), whatever runs it: a native agent has them in its tool list, an
// external runner through the MCP bridge. There the question is asked here,
// when the call arrives, because not every external agent asks for permission.

import { randomUUID } from 'node:crypto';
import { CANVAS_POLICY, CANVAS_PREFIX, canvasTools } from '../../canvas/tools.js';
import type { ConfirmDecision, ConfirmGateState, Tool } from '../../harness/index.js';
import type { AgentConfig, ProviderConfig } from '../../types.js';
import { getTaskBridgeUrl, sessionToolsToken } from './mcp_bridge.js';
import { isExternalRunner, type ExternalServers } from './plugin_turn.js';

export const CANVAS_SERVER = 'caretaker-canvas';

const listed = (name: string, list: readonly string[] = []): boolean =>
  list.includes(name) || list.includes(CANVAS_POLICY);

export const allowedCanvasTools = (agent: AgentConfig, sessionId: string): Tool[] =>
  canvasTools(sessionId).filter((t) => listed(t.name, agent.allowedTools));

export interface CanvasTurnExtras {
  /** For a native agent. */
  tools: Tool[];
  /** For an external one. */
  servers: ExternalServers;
  /** Calls to let through without a card, as the external runners name them:
   *  caretaker applies its own policy when they arrive. */
  approved: string[];
}

export function canvasTurnExtras(
  agent: AgentConfig,
  provider: ProviderConfig['type'],
  sessionId: string,
  gate: ConfirmGateState,
  askConfirm: (id: string, name: string, args: unknown) => Promise<ConfirmDecision>,
): CanvasTurnExtras {
  const tools = allowedCanvasTools(agent, sessionId);
  if (!isExternalRunner(provider)) return { tools, servers: {}, approved: [] };
  const url = getTaskBridgeUrl();
  if (tools.length === 0 || !url) return { tools: [], servers: {}, approved: [] };
  const guarded = tools.map((tool): Tool =>
    listed(tool.name, agent.confirmTools)
      ? {
          ...tool,
          execute: async (args, ctx) => {
            if (gate.needsAsk(tool.name)) {
              const decision = await askConfirm(randomUUID(), tool.name, args);
              gate.remember(tool.name, decision);
              if (decision === 'reject') return { content: 'Error: rejected by user' };
            }
            return tool.execute(args, ctx);
          },
        }
      : tool,
  );
  return {
    tools: [],
    servers: {
      [CANVAS_SERVER]: {
        type: 'http',
        url,
        headers: { Authorization: `Bearer ${sessionToolsToken(CANVAS_SERVER, agent.id, sessionId, guarded)}` },
      },
    },
    approved: tools.map((t) => `mcp__${CANVAS_SERVER}__${t.name.slice(CANVAS_PREFIX.length)}`),
  };
}
