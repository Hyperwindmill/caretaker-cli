import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run, __setFetch, __resetFetch } from './loop.js';
import { userMessage } from '../session/store.js';
import type { AgentConfig, ProviderConfig } from '../types.js';

const agent: AgentConfig = {
  id: 'a1',
  name: 'test',
  systemPrompt: '',
  provider: 'p',
  model: 'm',
  allowedTools: [],
  maxTurns: 5,
};
const provider: ProviderConfig = { name: 'p', endpoint: 'http://x' };

function sseResponse(lines: string[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const enc = new TextEncoder();
      for (const l of lines) controller.enqueue(enc.encode(l));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const SINGLE_TURN_TEXT = [
  'data: {"choices":[{"delta":{"content":"hi"},"finish_reason":null}]}\n\n',
  'data: {"choices":[{"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":1}}\n\n',
  'data: [DONE]\n\n',
];

test('loop: happy path emits one assistant message and stop=done', async () => {
  __setFetch(async () => sseResponse(SINGLE_TURN_TEXT));
  try {
    const seen: string[] = [];
    const result = await run(
      { agent, provider, tools: [], prompt: 'say hi' },
      {
        onMessage: async (m) => {
          seen.push(m.role);
        },
      },
    );
    assert.equal(result.stop, 'done');
    assert.equal(result.text, 'hi');
    assert.deepEqual(seen, ['assistant']);
  } finally {
    __resetFetch();
  }
});

test('loop: maxTurns=0 means unlimited (does not fall back to 30)', async () => {
  let calls = 0;
  __setFetch(async () => {
    calls++;
    return sseResponse(SINGLE_TURN_TEXT);
  });
  try {
    const result = await run(
      { agent: { ...agent, maxTurns: 0 }, provider, tools: [], prompt: 'say hi' },
      {},
    );
    assert.equal(result.stop, 'done');
    assert.equal(calls, 1, 'single-turn response → one fetch');
  } finally {
    __resetFetch();
  }
});

const TOOL_CALL_TURN = [
  'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"do_thing","arguments":"{}"}}]}}]}\n\n',
  'data: {"choices":[{"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":2,"completion_tokens":1}}\n\n',
  'data: [DONE]\n\n',
];
const FINAL_TURN = [
  'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":null}]}\n\n',
  'data: {"choices":[{"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1}}\n\n',
  'data: [DONE]\n\n',
];

function makeFakeTool(opts: { onExec?: () => void } = {}): import('./tools/index.js').Tool {
  return {
    name: 'do_thing',
    description: 'test tool',
    parameters: { type: 'object', properties: {} },
    execute: async () => {
      opts.onExec?.();
      return { content: 'executed' };
    },
  };
}

test("loop: confirmTool=reject skips execute and emits 'rejected by user'", async () => {
  let call = 0;
  __setFetch(async () => sseResponse(call++ === 0 ? TOOL_CALL_TURN : FINAL_TURN));
  let executed = false;
  const toolMessages: string[] = [];
  try {
    await run(
      {
        agent,
        provider,
        tools: [
          makeFakeTool({
            onExec: () => {
              executed = true;
            },
          }),
        ],
        prompt: 'go',
      },
      {
        confirmTool: async () => 'reject',
        onMessage: async (m) => {
          if (m.role === 'tool') toolMessages.push(m.content);
        },
      },
    );
    assert.equal(executed, false, 'execute must NOT run after reject');
    assert.deepEqual(toolMessages, ['Error: rejected by user']);
  } finally {
    __resetFetch();
  }
});

test('loop: confirmTool=once proceeds with execute', async () => {
  let call = 0;
  __setFetch(async () => sseResponse(call++ === 0 ? TOOL_CALL_TURN : FINAL_TURN));
  let executed = false;
  try {
    await run(
      {
        agent,
        provider,
        tools: [
          makeFakeTool({
            onExec: () => {
              executed = true;
            },
          }),
        ],
        prompt: 'go',
      },
      { confirmTool: async () => 'once' },
    );
    assert.equal(executed, true, 'execute must run after once');
  } finally {
    __resetFetch();
  }
});

test('loop: confirmTool that throws is treated as a reject (fail-safe)', async () => {
  let call = 0;
  __setFetch(async () => sseResponse(call++ === 0 ? TOOL_CALL_TURN : FINAL_TURN));
  let executed = false;
  const toolMessages: string[] = [];
  try {
    await run(
      {
        agent,
        provider,
        tools: [
          makeFakeTool({
            onExec: () => {
              executed = true;
            },
          }),
        ],
        prompt: 'go',
      },
      {
        confirmTool: async () => {
          throw new Error('ui blew up');
        },
        onMessage: async (m) => {
          if (m.role === 'tool') toolMessages.push(m.content);
        },
      },
    );
    assert.equal(executed, false, 'execute must NOT run when gate throws');
    assert.equal(toolMessages.length, 1);
    assert.match(toolMessages[0]!, /confirm gate threw: ui blew up/);
  } finally {
    __resetFetch();
  }
});

test('loop: no confirmTool callback → tools execute as before', async () => {
  let call = 0;
  __setFetch(async () => sseResponse(call++ === 0 ? TOOL_CALL_TURN : FINAL_TURN));
  let executed = false;
  try {
    await run(
      {
        agent,
        provider,
        tools: [
          makeFakeTool({
            onExec: () => {
              executed = true;
            },
          }),
        ],
        prompt: 'go',
      },
      {},
    );
    assert.equal(executed, true);
  } finally {
    __resetFetch();
  }
});

test('loop: agent.plugins is plumbed to ToolContext.activePlugins (not injected into system prompt)', async () => {
  // The previous behavior — injecting SKILL.md content into the system
  // prompt — has been replaced by the on-demand list_skills/read_skill
  // tools. The loop now exposes agent.plugins via ToolContext.activePlugins
  // and leaves the system prompt clean of skill markup.
  type CapturedBody = { messages?: Array<{ role: string; content: string | null }> };
  let capturedBody: CapturedBody | null = null;
  __setFetch(async (_url, init) => {
    capturedBody = JSON.parse(init.body as string) as CapturedBody;
    return sseResponse(TOOL_CALL_TURN);
  });

  let seenActive: string[] | undefined;
  const probeTool: import('./tools/index.js').Tool = {
    name: 'do_thing',
    description: 'probe',
    parameters: { type: 'object', properties: {} },
    execute: async (_args, ctx) => {
      seenActive = ctx.activePlugins;
      return { content: 'ok' };
    },
  };

  try {
    // Two-turn flow: tool call, then a final assistant message that ends.
    let call = 0;
    __setFetch(async (_url, init) => {
      capturedBody = JSON.parse(init.body as string) as CapturedBody;
      call++;
      return sseResponse(call === 1 ? TOOL_CALL_TURN : FINAL_TURN);
    });
    await run(
      {
        agent: { ...agent, plugins: ['my-plugin', 'other'] },
        provider,
        tools: [probeTool],
        prompt: 'hi',
      },
      {},
    );
    assert.deepEqual(seenActive, ['my-plugin', 'other']);
    const body = capturedBody as CapturedBody | null;
    const sys = body?.messages?.find((m) => m.role === 'system')?.content ?? '';
    assert.ok(!sys.includes('<skill'), 'system prompt must not include skill markup anymore');
  } finally {
    __resetFetch();
  }
});

test('loop: agent.plugins=[] does not change the system prompt', async () => {
  type CapturedBody = { messages?: Array<{ role: string; content: string | null }> };
  let captured: CapturedBody | null = null;
  __setFetch(async (_url, init) => {
    captured = JSON.parse(init.body as string) as CapturedBody;
    return sseResponse(SINGLE_TURN_TEXT);
  });
  try {
    await run({ agent, provider, tools: [], prompt: 'hi' }, {});
    const sys =
      (captured as CapturedBody | null)?.messages?.find((m) => m.role === 'system')?.content ?? '';
    assert.ok(!sys.includes('<skill'), 'no skill tags expected when plugins is empty');
  } finally {
    __resetFetch();
  }
});

test('loop: onMessage rejection is contained — turn completes, run resolves', async () => {
  __setFetch(async () => sseResponse(SINGLE_TURN_TEXT));
  const origConsoleError = console.error;
  console.error = () => {};
  try {
    const result = await run(
      { agent, provider, tools: [], prompt: 'say hi' },
      {
        onMessage: async () => {
          throw new Error('boom');
        },
      },
    );
    assert.equal(result.stop, 'done', 'loop must NOT propagate persistence errors');
    assert.equal(result.text, 'hi');
  } finally {
    console.error = origConsoleError;
    __resetFetch();
  }
});

test('loop: voiceConversation flag appends the <voice-conversation> block to the system prompt', async () => {
  type CapturedBody = { messages?: Array<{ role: string; content: string | null }> };
  let captured: CapturedBody | null = null;
  __setFetch(async (_url, init) => {
    captured = JSON.parse(init.body as string) as CapturedBody;
    return sseResponse(SINGLE_TURN_TEXT);
  });
  try {
    await run(
      { agent, provider, tools: [], prompt: 'hi', voiceConversation: true },
      {},
    );
    const sys =
      (captured as CapturedBody | null)?.messages?.find((m) => m.role === 'system')?.content ?? '';
    assert.ok(
      sys.includes('<voice-conversation>'),
      'system prompt must include the voice-conversation block when the flag is set',
    );
    assert.ok(
      sys.includes('Write for the ear'),
      'system prompt must include the voice-conversation prelude text when the flag is set',
    );
  } finally {
    __resetFetch();
  }
});

test('loop: without voiceConversation the system prompt has no voice-conversation prelude', async () => {
  type CapturedBody = { messages?: Array<{ role: string; content: string | null }> };
  let captured: CapturedBody | null = null;
  __setFetch(async (_url, init) => {
    captured = JSON.parse(init.body as string) as CapturedBody;
    return sseResponse(SINGLE_TURN_TEXT);
  });
  try {
    await run(
      { agent, provider, tools: [], prompt: 'hi' },
      {},
    );
    const sys =
      (captured as CapturedBody | null)?.messages?.find((m) => m.role === 'system')?.content ?? '';
    // Use the prelude body text, which is unique to the prelude — the tag name
    // `<voice-conversation>` can also appear in project context files (e.g.
    // CLAUDE.md) that the loop loads.
    assert.ok(
      !sys.includes('Write for the ear'),
      'system prompt must NOT include the voice-conversation prelude text when the flag is absent',
    );
  } finally {
    __resetFetch();
  }
});

/** Answers `turns` in order and records the messages of each request. */
function scriptedProvider(turns: string[][]) {
  const requests: any[][] = [];
  __setFetch(async (_url, init) => {
    requests.push(JSON.parse(String(init.body)).messages);
    return sseResponse(turns[requests.length - 1]);
  });
  return requests;
}
const queuedOnce = (text: string) => {
  let left: string | null = text;
  return async () => {
    const t = left;
    left = null;
    return t === null ? null : userMessage(t);
  };
};

test('loop: a queued message goes with the tool results, before the next answer', async () => {
  const requests = scriptedProvider([TOOL_CALL_TURN, FINAL_TURN]);
  try {
    const seen: string[] = [];
    await run(
      { agent, provider, tools: [makeFakeTool()], prompt: 'go', takeQueued: queuedOnce('and this') },
      { onMessage: (m) => void seen.push(m.role) },
    );
    assert.deepEqual(requests[1].slice(-2).map((m) => [m.role, m.content]), [['tool', 'executed'], ['user', 'and this']]);
    assert.deepEqual(seen, ['assistant', 'tool', 'user', 'assistant']);
  } finally {
    __resetFetch();
  }
});

test('loop: a message queued during the last answer keeps the run going', async () => {
  const requests = scriptedProvider([SINGLE_TURN_TEXT, FINAL_TURN]);
  try {
    const result = await run({ agent, provider, tools: [], prompt: 'go', takeQueued: queuedOnce('and this') });
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[1].slice(-2).map((m) => m.role), ['assistant', 'user']);
    assert.equal(result.stop, 'done');
  } finally {
    __resetFetch();
  }
});

test('loop: at the turn cap the queue is left alone', async () => {
  scriptedProvider([SINGLE_TURN_TEXT]);
  try {
    let asked = 0;
    await run({ agent: { ...agent, maxTurns: 1 }, provider, tools: [], prompt: 'go', takeQueued: async () => (asked++, null) });
    assert.equal(asked, 0);
  } finally {
    __resetFetch();
  }
});

test('loop: a call is told while it is written, and a run stopped then does not make it', async () => {
  const stop = new AbortController();
  const piece = (fn: object) => `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: fn }] } }] })}\n\n`;
  const text = new TextEncoder();
  __setFetch(async (_url, init) =>
    new Response(
      new ReadableStream({
        async start(c) {
          c.enqueue(text.encode(piece({ name: 'do_thing', arguments: '{"command":"' })));
          init?.signal?.addEventListener('abort', () => c.error(init.signal!.reason));
          while (!init?.signal?.aborted) {
            c.enqueue(text.encode(piece({ arguments: Array.from({ length: 80 }, () => Math.random().toString(36)).join(' ') })));
            await new Promise((r) => setTimeout(r, 20));
          }
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } },
    ),
  );
  const drafts: import('./loop.js').ToolDraft[] = [];
  let calls = 0;
  try {
    // As with a real fetch, the abort comes out of the stream.
    const run1 = run(
      { agent, provider, tools: [makeFakeTool({ onExec: () => void calls++ })], prompt: 'go', signal: stop.signal },
      {
        onToolCall: () => void calls++,
        onToolDraft: (d) => {
          drafts.push(d);
          if (drafts.length === 3) stop.abort();
        },
      },
    );
    await assert.rejects(run1, { name: 'AbortError' });
    assert.equal(calls, 0);
    assert.equal(drafts[0].start, '{"command":"');
    assert.ok(drafts[2].chars > drafts[1].chars && drafts[2].end.length === 400);
  } finally {
    __resetFetch();
  }
});
