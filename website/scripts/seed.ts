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
import { mkdir, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const cli = (rel: string) => new URL(`../../packages/cli/src/${rel}`, import.meta.url).href;

/** `llmUrl`: the provider's endpoint; only the supervisor's shot calls it (fake_llm.ts). */
export async function seed(home: string, llmUrl = 'http://127.0.0.1:9'): Promise<void> {
  if (process.env.CARETAKER_HOME !== home) throw new Error('set CARETAKER_HOME to the seed home first');
  const json = await import(cli('store/json.ts'));
  const sessions = await import(cli('session/store.ts'));
  const db = await import(cli('store/db.ts'));
  const registry = await import(cli('acp/registry.ts'));
  const canvas = await import(cli('canvas/store.ts'));
  const cycles = await import(cli('cli/web/scheduler/task_cycle.ts'));

  // A readable path for the screenshots. It need not exist: nothing runs in it
  // (no task is left in a status the scheduler picks up), and capture.ts hides
  // the mark of a missing folder.
  const projectDir = '/home/you/code/acme-api';
  // This one exists: the supervisor's shot runs a command in it.
  const storefront = join(home, 'demo', 'storefront');
  await mkdir(storefront, { recursive: true });
  await writeFile(
    join(storefront, 'package.json'),
    JSON.stringify({ name: 'storefront', private: true, scripts: { test: `node -e "console.log('14 tests passed')"` } })
  );

  await json.saveConfig({
    port: 3000,
    updateCheck: false,
    providers: [
      { name: 'Local LLM', type: 'openai', endpoint: `${llmUrl}/v1` },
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
    supervisor: {
      enabled: false,
      agentId: '',
      rules: 'Pushing to a work branch is always fine. Never touch the infra folder without asking me.',
    },
    memory: { agentId: 'planner' },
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
      allowedTools: ['read_file', 'glob', 'grep', 'edit', 'write', 'bash', 'invoke_agent', 'mcp__canvas__*'],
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
    const meta = await sessions.createSession({ agentId, title, workingDir });
    const { id } = meta;
    const day = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
    await utimes(join(home, 'sessions', agentId, `${id}.jsonl`), day, day);
    return meta;
  };
  await older('planner', 'Plan the invoices export', projectDir, 1);
  const unread = await older('reviewer', 'Check the auth middleware', projectDir, 1.001);
  await writeFile(join(home, 'unread-chats.json'), JSON.stringify({ chats: { [unread.id]: 'unread' }, tasks: {} }));
  await older('developer', 'Rename the image loader', storefront, 2);
  await older('planner', 'Outline the release post', '/home/you/notes', 12);

  // A finished chat: question, a tool call with its result, a markdown answer.
  const meta = await sessions.createSession({ agentId: 'developer', title: 'Why is /orders slow?', workingDir: projectDir });
  const say = (to: unknown) => (role: string, content: string, extra: Record<string, unknown> = {}) =>
    sessions.appendMessage(to, {
      v: 1,
      type: 'message',
      id: crypto.randomUUID(),
      role,
      ...(role === 'assistant' ? { model: 'qwen3-coder-30b' } : {}),
      content,
      createdAt: new Date().toISOString(),
      ...extra,
    });
  const msg = say(meta);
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

  // A chat with a canvas beside it.
  const plan = await sessions.createSession({ agentId: 'developer', title: 'Release 2.4 plan', workingDir: storefront });
  const tell = say(plan);
  const page = await canvas.createCanvas({ sessionId: plan.id, name: 'Release 2.4', format: 'html', content: RELEASE_PLAN });
  await tell('user', 'Show me in a canvas where we are with release 2.4.');
  await tell('assistant', '', {
    parts: [{ type: 'tool_use', id: 'canvas-1', name: 'mcp__canvas__canvas_create', args: { name: 'Release 2.4', format: 'html' } }],
  });
  await tell('tool', `Canvas ${page.id}: "Release 2.4".`, { toolCallId: 'canvas-1' });
  const summary =
    'Here it is. Two of the four parts are done and the checkout tests are running. The one thing that can move the date is the **payment provider’s sandbox**: without it we cannot try refunds.';
  await tell('assistant', summary, { parts: [{ type: 'text', text: summary }] });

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
  // Each note is left by a cycle, whose card comes before it.
  const cycle = async (agentId: string, role: string, agentLabel: string, outcome: string, note: Record<string, unknown>) => {
    const recorder = await cycles.openCycle({ task, agent: { id: agentId }, role, agentLabel, prompt: task.objective });
    await db.addTaskMessage({ taskId: task.id, role: 'assistant', agentLabel, ...note });
    await recorder.close({ outcome });
  };
  await cycle('planner', 'planner', 'Planner · qwen3-coder-30b', 'plan', {
    messageType: 'plan',
    content: [
      '## Plan',
      '1. Add `cursor` and `limit` to the query schema in `src/routes/orders.ts`.',
      '2. Translate them to `take`/`cursor` in the `findMany` call; default 50, clamp to 200.',
      '3. Return `{ orders, nextCursor }` — `orders` stays at the top level.',
      '4. Integration tests: first page, middle page, last page, limit above the cap.',
    ].join('\n'),
  });
  await cycle('developer', 'developer', 'Developer · qwen3-coder-30b', 'completed', {
    messageType: 'chat',
    content: 'Pagination is in and the first two checklist items are done. Next cycle: the integration tests.',
  });
  await cycle('reviewer', 'reviewer', 'Reviewer · claude', 'review-changes', {
    messageType: 'review',
    content: 'The clamp uses `Math.min(limit, 200)` before validating, so `limit=-5` reaches the query. Validate first, then clamp.',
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
  registry.__setFetch(async (url: string) => {
    const answer = await fetch(url).catch(() => null);
    return answer?.ok ? answer : fetch(REGISTRY_RELEASE);
  });
  await registry.fetchAcpRegistry();
  registry.__resetFetch();
}

/** The same registry as the CDN's, for networks where that is not reachable. */
const REGISTRY_RELEASE = 'https://github.com/agentclientprotocol/registry/releases/latest/download/registry.json';

const RELEASE_PLAN = `<style>
  .tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 16px 0 24px; }
  .tile { border: 1px solid rgba(128, 128, 128, 0.3); border-radius: 12px; padding: 12px 14px; }
  .tile b { display: block; font-size: 1.6em; }
  .bar { height: 10px; border-radius: 5px; background: rgba(128, 128, 128, 0.25); overflow: hidden; margin: 4px 0 14px; }
  .bar i { display: block; height: 100%; border-radius: 5px; background: #1fa3e5; }
  .row { display: flex; justify-content: space-between; }
</style>
<h1>Release 2.4</h1>
<p>Guest checkout, refunds from the back office, faster product pages.</p>
<div class="tiles">
  <div class="tile"><b>2 / 4</b>parts done</div>
  <div class="tile"><b>9 days</b>to the date</div>
  <div class="tile"><b>1</b>risk open</div>
</div>
<h2>Progress</h2>
<div class="row"><span>Faster product pages</span><span>100%</span></div><div class="bar"><i style="width: 100%"></i></div>
<div class="row"><span>Guest checkout: forms</span><span>100%</span></div><div class="bar"><i style="width: 100%"></i></div>
<div class="row"><span>Guest checkout: tests</span><span>60%</span></div><div class="bar"><i style="width: 60%"></i></div>
<div class="row"><span>Refunds</span><span>15%</span></div><div class="bar"><i style="width: 15%"></i></div>
<h2>Open risk</h2>
<table>
  <tr><th>What</th><th>If it happens</th><th>Who</th></tr>
  <tr><td>Payment sandbox not ready by Tuesday</td><td>Refunds move to 2.5</td><td>Payments team</td></tr>
</table>`;

// Standalone: `tsx scripts/seed.ts <home>` (the home must not exist yet).
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const home = process.argv[2];
  if (!home) throw new Error('usage: tsx scripts/seed.ts <home>');
  process.env.CARETAKER_HOME = home;
  await seed(home);
  console.log(`seeded ${home}`);
}
