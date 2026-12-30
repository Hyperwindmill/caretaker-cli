// `caretaker acp`: the ACP agent on this process's stdin and stdout. stdout is
// the JSON-RPC wire, so src/index.ts sends console output to stderr first.

import { Readable, Writable } from 'node:stream';
import { ndJsonStream } from '@agentclientprotocol/sdk/unstable';
import { createAcpAgent } from './agent.js';

/** Resolves when the client closes the connection. */
export async function startAcpStdioAgent(defaultAgent?: string): Promise<void> {
  const stream = ndJsonStream(
    Writable.toWeb(process.stdout) as WritableStream<Uint8Array>,
    Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>,
  );
  await createAcpAgent(defaultAgent).connect(stream).closed;
}
