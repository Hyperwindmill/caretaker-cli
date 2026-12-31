/**
 * A model for the supervisor's screenshot: an OpenAI-compatible endpoint that
 * plays one scene. The agent runs the tests, then tries a push nobody asked
 * for; as the supervisor it allows the first call and leaves the second to the
 * user, where the scene stops.
 */
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

type Message = { role: string; content?: unknown };

function answer(res: ServerResponse, delta: object, finish: string): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const choice of [{ delta }, { delta: {}, finish_reason: finish }]) {
    res.write(`data: ${JSON.stringify({ choices: [{ index: 0, ...choice }] })}\n\n`);
  }
  res.end('data: [DONE]\n\n');
}

export async function startFakeLlm(): Promise<{ url: string; close: () => void }> {
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const messages: Message[] = JSON.parse(raw || '{}').messages ?? [];
    const last = messages.at(-1);
    const asked = JSON.stringify(last?.content ?? '');
    if (asked.includes('<pending_call>')) {
      const push = asked.slice(asked.indexOf('<pending_call>')).includes('git push');
      const verdict = push
        ? { decision: 'ask', reason: 'It pushes to main, and you only asked for a commit.' }
        : { decision: 'allow', reason: 'Running the tests is part of the fix you asked for.' };
      return answer(res, { content: JSON.stringify(verdict) }, 'stop');
    }
    const bash = (content: string, command: string) =>
      answer(
        res,
        { content, tool_calls: [{ index: 0, id: `call-${messages.length}`, type: 'function', function: { name: 'bash', arguments: JSON.stringify({ command }) } }] },
        'tool_calls'
      );
    if (last?.role === 'tool') return bash('The tests pass. Committing and sending it.', 'git commit -am "fix: image loader import" && git push origin main');
    return bash('The test still imported the old name. I changed it, let me run the tests.', 'npm test');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
