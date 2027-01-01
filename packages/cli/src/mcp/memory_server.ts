// Serves memory_read to external agents (ACP), which take tools only as MCP
// servers: the other half of the <memories> block, whose titles they are shown.
// It belongs to the harness and not to the web server, because every surface
// shows that block. One loopback listener per process, started the first time
// an agent needs it, on a free port and behind a random token.

import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { memoryReadTool } from '../harness/tools/builtin/memory_tools.js';
import { buildBuiltinMcpServer } from './builtin_server.js';

export const MEMORY_SERVER = 'caretaker-memory';

type HttpServer = { type: 'http'; url: string; headers: Record<string, string> };

/** What external agents call it: claude-agent-acp, then codex-acp. */
const CALL_NAMES = new Set([`mcp__${MEMORY_SERVER}__memory_read`, `${MEMORY_SERVER}: memory_read`]);
export const isMemoryCall = (call: { name?: string | null; title?: string | null }): boolean =>
  CALL_NAMES.has(call.name ?? '') || CALL_NAMES.has(call.title ?? '');

let started: Promise<HttpServer> | null = null;

export function memoryServer(): Promise<HttpServer> {
  started ??= start().catch((err) => {
    started = null;
    throw err;
  });
  return started;
}

async function start(): Promise<HttpServer> {
  const authorization = `Bearer ${randomBytes(24).toString('hex')}`;
  const http = createServer(async (req, res) => {
    if (req.headers.authorization !== authorization) return void res.writeHead(401).end();
    if (req.method !== 'POST') return void res.writeHead(405, { Allow: 'POST' }).end();
    try {
      // Stateless: a server of its own for each request, like the task bridge.
      const server = buildBuiltinMcpServer({ name: MEMORY_SERVER, version: '0.0.0' }, { tools: [memoryReadTool] });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (err) {
      console.warn('[memory] MCP request failed:', err);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  // It must not keep a process alive that has nothing else to do.
  http.on('connection', (socket) => socket.unref());
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(0, '127.0.0.1', resolve);
  });
  http.unref();
  const { port } = http.address() as AddressInfo;
  return { type: 'http', url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: authorization } };
}
