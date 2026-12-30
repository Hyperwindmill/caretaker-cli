// `caretaker acp`: the ACP agent on this process's stdin and stdout. stdout is
// the JSON-RPC wire, so src/index.ts sends console output to stderr first.

import { Readable, Writable } from 'node:stream';
import { ndJsonStream, type Stream } from '@agentclientprotocol/sdk/unstable';
import { createAcpAgent } from './agent.js';

/** Replaces half emojis (a tool output cut at a length, say) in what is sent:
 *  Zed drops a whole message that holds one. */
export function wellFormedStream(stream: Stream): Stream {
  const writer = stream.writable.getWriter();
  return {
    readable: stream.readable,
    writable: new WritableStream({
      write: (message) =>
        writer.write(
          JSON.parse(
            JSON.stringify(message, (_key, value) =>
              typeof value === 'string' ? value.replace(/\p{Surrogate}/gu, '\uFFFD') : value,
            ),
          ),
        ),
      close: () => writer.close(),
      abort: (reason) => writer.abort(reason),
    }),
  };
}

/** Resolves when the client closes the connection. */
export async function startAcpStdioAgent(defaultAgent?: string): Promise<void> {
  const stream = ndJsonStream(
    Writable.toWeb(process.stdout) as WritableStream<Uint8Array>,
    Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>,
  );
  await createAcpAgent(defaultAgent).connect(wellFormedStream(stream)).closed;
}
