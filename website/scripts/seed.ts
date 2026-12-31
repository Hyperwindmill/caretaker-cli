/**
 * Seeds a throwaway CARETAKER_HOME with generic demo data for the website
 * screenshots, through the CLI's own store APIs (never hand-written files).
 *
 * The caller must set process.env.CARETAKER_HOME before calling seed(): the
 * store resolves paths at call time, and the modules are imported lazily here.
 *
 * No task is left in a status the scheduler runs (planning / active /
 * reviewing): the web server's task heartbeat would run it against the fake
 * provider and change what the screenshots show.
 */
import { utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const cli = (rel: string) => new URL(`../../packages/cli/src/${rel}`, import.meta.url).href;

export async function seed(home: string): Promise<void> {
  if (process.env.CARETAKER_HOME !== home) throw new Error('set CARETAKER_HOME to the seed home first');
  const json = await import(cli('store/json.ts'));
  const sessions = await import(cli('session/store.ts'));
  const db = await import(cli('store/db.ts'));
  const registry = await import(cli('acp/registry.ts'));

  // A readable path for the screenshots. It need not exist: nothing runs in it
  // (no task is left in a status the scheduler picks up), and capture.ts hides
  // the mark of a missing folder.
  const projectDir = '/home/you/code/acme-api';

  await json.saveConfig({
    port: 3000,
    updateCheck: false,
    providers: [
      { name: 'Local LLM', type: 'openai', endpoint: 'http://127.0.0.1:9/v1' },
      {
        name: 'Claude (ACP)',
        type: 'acp',
        endpoint: '',
        command: 'npx',
        args: ['-y', '@agentclientprotocol/claude-agent-acp'],
      },
    ],
    projects: [
      {
        id: 'acme-api',
        name: 'Acme API',
        description: 'REST backend for the Acme storefront.',
        workingDir: projectDir,
        agentId: 'developer',
        plannerAgentId: 'planner',
        reviewerAgentId: 'reviewer',
        active: true,
        reviewEnabled: true,
        bootstrapCommands: ['pnpm install --frozen-lockfile'],
        teardownCommands: ['sh scripts/drop-test-db.sh'],
        maxRunSeconds: 600,
      },
    ],
    scheduler: {
      tasks: [
        {
          id: 'daily-digest',
          name: 'Daily repo digest',
          type: 'heartbeat',
          enabled: true,
          agentId: 'developer',
          cron: '0 8 * * 1-5',
          prompt: 'Summarise yesterday’s commits on main and list anything that looks risky.',
        },
      ],
    },
    voice: {
      enabled: true,
      endpoint: 'https://speech.example.com/v1',
      sttModel: 'whisper-1',
      ttsEngine: 'endpoint',
      ttsModel: 'tts-1',
      ttsVoice: 'alloy',
      lang: 'en-US',
    },
  });

  const base = { provider: 'Local LLM', model: 'qwen3-coder-30b' };
  await json.saveAgents([
    {
      id: 'developer',
      name: 'Developer',
      ...base,
      systemPrompt: 'You are a careful senior developer. Prefer small, tested changes.',
      allowedTools: ['read_file', 'glob', 'grep', 'edit', 'write', 'bash', 'invoke_agent'],
      confirmTools: ['bash'],
      workingDir: projectDir,
    },
    {
      id: 'planner',
      name: 'Planner',
      ...base,
      systemPrompt: 'You explore the codebase and write precise implementation plans.',
      allowedTools: ['read_file', 'glob', 'grep'],
      workingDir: projectDir,
    },
    {
      id: 'reviewer',
      name: 'Reviewer',
      provider: 'Claude (ACP)',
      model: 'claude',
      systemPrompt: 'You review diffs for correctness bugs before anything is merged.',
      allowedTools: [],
      workingDir: projectDir,
    },
  ]);

  // Company for the sidebar: other agents, another folder, other days.
  const older = async (agentId: string, title: string, workingDir: string, daysAgo: number) => {
    const { id } = await sessions.createSession({ agentId, title, workingDir });
    const day = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
    await utimes(join(home, 'sessions', agentId, `${id}.jsonl`), day, day);
  };
  await older('planner', 'Plan the invoices export', projectDir, 1);
  await older('reviewer', 'Check the auth middleware', projectDir, 4);
  await older('developer', 'Rename the image loader', '/home/you/code/storefront', 2);
  await older('planner', 'Outline the release post', '/home/you/notes', 12);

  // A finished chat: question, a tool call with its result, a markdown answer.
  const meta = await sessions.createSession({ agentId: 'developer', title: 'Why is /orders slow?', workingDir: projectDir });
  const msg = (role: string, content: string, extra: Record<string, unknown> = {}) =>
    sessions.appendMessage(meta, {
      v: 1,
      type: 'message',
      id: crypto.randomUUID(),
      role,
      content,
      createdAt: new Date().toISOString(),
      ...extra,
    });
  await msg('user', 'The /orders endpoint got slow after last week’s release. Can you find out why?');
  await msg('assistant', 'Let me look at the orders route first.', {
    parts: [
      { type: 'text', text: 'Let me look at the orders route first.' },
      { type: 'tool_use', id: 'call-1', name: 'grep', args: { pattern: 'findMany', path: 'src/routes/orders.ts' } },
    ],
  });
  await msg('tool', 'src/routes/orders.ts:42:  const orders = await db.order.findMany({ include: { items: true, customer: true } });', {
    toolCallId: 'call-1',
  });
  const answer = [
    'Found it. `GET /orders` now loads **every order with its items and customer** in one query:',
    '',
    '```ts',
    'const orders = await db.order.findMany({ include: { items: true, customer: true } });',
    '```',
    '',
    'Last week’s release dropped the `take`/`skip` pagination, so the endpoint reads the whole table.',
    '',
    '| | Before | Now |',
    '|---|---|---|',
    '| Rows per request | 50 | ~48,000 |',
    '| p95 latency | 120 ms | 3.4 s |',
    '',
    'I suggest restoring pagination with a default page size of 50. Want me to prepare the change?',
  ].join('\n');
  await msg('assistant', answer, { parts: [{ type: 'text', text: answer }] });

  // Tasks: the showcased one is paused mid-way, with a plan and a review.
  const item = (text: string, status: string, order: number) => ({ id: `i${order}`, text, status, order });
  const task = await db.createTask({
    projectId: 'acme-api',
    title: 'Restore pagination on GET /orders',
    objective: 'Bring back cursor pagination on GET /orders (default page size 50) and cover it with tests.',
    checklist: [
      item('Add cursor/limit query parameters', 'done', 0),
      item('Default page size 50, max 200', 'done', 1),
      item('Integration tests for first, middle and last page', 'in_progress', 2),
      item('Document the parameters in the OpenAPI spec', 'pending', 3),
    ],
    status: 'paused',
    blockedReason: null,
    noProgressCount: 0,
    maxNoProgress: 3,
    lockedAt: null,
  });
  await db.addTaskMessage({
    taskId: task.id,
    role: 'user',
    messageType: 'chat',
    content: 'Keep the response shape backwards compatible: existing clients read `orders` at the top level.',
  });
  await db.addTaskMessage({
    taskId: task.id,
    role: 'assistant',
    messageType: 'plan',
    agentLabel: 'Planner · qwen3-coder-30b',
    content: [
      '## Plan',
      '1. Add `cursor` and `limit` to the query schema in `src/routes/orders.ts`.',
      '2. Translate them to `take`/`cursor` in the `findMany` call; default 50, clamp to 200.',
      '3. Return `{ orders, nextCursor }` — `orders` stays at the top level.',
      '4. Integration tests: first page, middle page, last page, limit above the cap.',
    ].join('\n'),
  });
  await db.addTaskMessage({
    taskId: task.id,
    role: 'assistant',
    messageType: 'chat',
    agentLabel: 'Developer · qwen3-coder-30b',
    content: 'Pagination is in and the first two checklist items are done. Next cycle: the integration tests.',
  });
  await db.addTaskMessage({
    taskId: task.id,
    role: 'assistant',
    messageType: 'review',
    agentLabel: 'Reviewer · claude',
    content: 'CHANGES_REQUESTED\n\nThe clamp uses `Math.min(limit, 200)` before validating, so `limit=-5` reaches the query. Validate first, then clamp.',
  });

  await db.createTask({
    projectId: 'acme-api',
    title: 'Upgrade the ORM to the next major',
    objective: 'Upgrade the ORM and fix the breaking changes.',
    checklist: [],
    status: 'draft',
    blockedReason: null,
    noProgressCount: 0,
    maxNoProgress: 3,
    lockedAt: null,
  });
  await db.createTask({
    projectId: 'acme-api',
    title: 'Add request IDs to the access log',
    objective: 'Every access log line carries the request ID from the X-Request-Id header.',
    checklist: [item('Middleware sets the request ID', 'done', 0), item('Logger prints it', 'done', 1)],
    status: 'done',
    blockedReason: null,
    noProgressCount: 0,
    maxNoProgress: 3,
    lockedAt: null,
  });
  await db.createTask({
    projectId: 'acme-api',
    title: 'Rotate the staging database credentials',
    objective: 'Rotate the staging DB password and update the deployment secrets.',
    checklist: [item('Generate a new password', 'done', 0), item('Update the deployment secret', 'pending', 1)],
    status: 'blocked',
    blockedReason: 'Needs access to the secrets manager — please grant the deploy role.',
    noProgressCount: 0,
    maxNoProgress: 3,
    lockedAt: null,
  });

  // The provider form lists ACP registry presets; fill the cache now so the
  // capture itself needs no network.
  await registry.fetchAcpRegistry();
}

// Standalone: `tsx scripts/seed.ts <home>` (the home must not exist yet).
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const home = process.argv[2];
  if (!home) throw new Error('usage: tsx scripts/seed.ts <home>');
  process.env.CARETAKER_HOME = home;
  await seed(home);
  console.log(`seeded ${home}`);
}
