/**
 * Regenerates the screenshots of the caretaker-tasks board (tasks-board.png,
 * tasks-board-remote.png): the page of plugin/claude-code as it sits, over a
 * stand-in for what the Claude desktop app gives it (the database and the
 * desktop API) with generic demo data. Nothing is run and nothing is reached:
 * the planner's answers are played too. By hand, `pnpm -F website screenshots:board`.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const boardDir = join(here, '../../plugin/claude-code/skills/board-setup/board');
const outDir = join(here, '../public/screenshots');
const TYPES: Record<string, string> = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png' };

const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const list = (...items: string[]) => (done: number) =>
  items.map((text, i) => ({ id: `i${i}`, text, status: i < done ? 'done' : 'pending' }));
const task = (projectId: string, seq: number, title: string, status: string, more: object = {}) => ({
  projectId, seq, title, status, objective: '', checklist: [], createdAt: at(300), updatedAt: at(60 + seq), ...more,
});
const cycle = (n: number, role: string, agentLabel: string, outcome: string, tools: number, minutesAgo: number) => ({
  taskId: 'shop-1', type: 'cycle', role: 'system', sessionId: `s-${n}`, cycleRole: role, runner: 'claude',
  cycleOutcome: outcome, agentLabel, tools, createdAt: at(minutesAgo),
});
const note = (type: string, agentLabel: string, content: string, minutesAgo: number) => ({
  taskId: 'shop-1', type, role: 'assistant', agentLabel, content, createdAt: at(minutesAgo),
});

const db = {
  settings: { board: { autoRun: false, maxCycles: 2 } },
  agents: {},
  projects: {
    shop: { name: 'Web shop', dir: '/home/you/code/shop', nextTaskSeq: 5 },
    docs: { name: 'Documentation', dir: '/home/you/code/docs', nextTaskSeq: 2 },
  },
  tasks: {
    'shop-1': task('shop', 1, 'Export orders as CSV', 'done', {
      updatedAt: at(5),
      branch: 'caretaker/task-shop-1-export-orders-as-csv',
      objective:
        'Add a **Download CSV** button to the orders page.\n\nDone when the file holds one row per order, with the same filters as the list, and the export has a test.',
      checklist: list('Endpoint that streams the filtered orders as CSV', 'Button on the orders page', 'Test for the filters and the escaping')(3),
    }),
    'shop-2': task('shop', 2, 'Remember the cart between visits', 'active', {
      checklist: list('Store the cart', 'Restore it at the first page', 'Drop products no longer sold')(1),
    }),
    'shop-3': task('shop', 3, 'Search by product code', 'planning'),
    'shop-4': task('shop', 4, 'Invoice PDF shows the wrong VAT label', 'blocked', { blockedReason: 'Which label do reverse-charge invoices need?' }),
    'docs-1': task('docs', 1, 'Document the returns flow', 'draft'),
  },
  messages: {
    'c-1': cycle(1, 'planner', 'Planner · opus', 'plan', 9, 48),
    m1: note(
      'plan',
      'Planner · opus',
      '1. Add `GET /orders.csv`, reusing the list query so the filters cannot drift.\n2. Stream the rows; quote fields that hold commas, quotes or line breaks.\n3. Put the button next to the filters.\n4. Test: filters applied, escaping, an empty result.',
      46
    ),
    'c-2': cycle(2, 'developer', 'Developer · sonnet', 'completed', 34, 45),
    m2: note(
      'handoff',
      'Developer · sonnet',
      'The export is in: `orders.csv` shares the list query, the button sits next to the filters, and 6 tests cover filters, escaping and the empty case. The whole suite passes.',
      28
    ),
    'c-3': cycle(3, 'reviewer', 'Reviewer · opus', 'review-pass', 12, 27),
    m3: note('review', 'Reviewer · opus', 'The diff matches the objective and the tests exercise the escaping for real. Nothing to change.\n\nPASS', 22),
  },
};

const files = {
  'orchestrator.json': {
    enabled: true, name: 'Task board on my laptop', endpoint: 'https://planner.example.com', token: 'demo',
    pollSeconds: 15, policy: 'approve', instanceId: 'demo',
  },
};
/** What the planner answers, by the last part of the address. */
const planner = {
  register: { ok: true, name: 'Team planner' },
  poll: {
    messages: [
      { id: 'a', method: 'GET', path: '/api/projects' },
      { id: 'b', method: 'GET', path: '/api/projects/shop/tasks' },
      {
        id: 'c', method: 'POST', path: '/api/projects/shop/tasks',
        body: { title: 'Show stock on the product page', objective: 'Show "In stock" or the restock date under the price.', startActive: true },
      },
    ],
  },
};

/** Runs in the page, before its own scripts. */
function standIn({ db, files, planner }: { db: Record<string, Record<string, any>>; files: Record<string, unknown>; planner: Record<string, unknown> }) {
  const snap = (docs: [string, any][]) => ({
    docs: docs.map(([id, data]) => ({ id, exists: true, data: () => data })),
    metadata: { fromCache: false },
  });
  const collection = (name: string, keep = (_: any) => true): any => {
    const read = () => snap(Object.entries(db[name] ?? {}).filter(([, d]) => keep(d)));
    return {
      get: async () => read(),
      onSnapshot: (on: (s: unknown) => void) => (setTimeout(() => on(read())), () => {}),
      where: (field: string, _op: string, value: unknown) => collection(name, (d) => d[field] === value),
      add: async () => ({ id: 'new' }),
    };
  };
  const doc = (path: string) => {
    const [name, id] = path.split('/');
    const data = db[name]?.[id];
    return { get: async () => ({ id, exists: !!data, data: () => data }), set: async () => {}, update: async () => {}, delete: async () => {} };
  };
  const spawn = (_cmd: string, args: string[] = []) => {
    const on: Record<string, ((v: unknown) => void)[]> = {};
    const listen = (prefix: string) => (event: string, fn: (v: unknown) => void) => void (on[prefix + event] ??= []).push(fn);
    const emit = (event: string, value: unknown) => (on[event] ?? []).forEach((fn) => fn(value));
    let input = '';
    const end = async () => {
      setTimeout(() => {
        const call = /url = "[^"]*\/(\w+)"/.exec(input)?.[1];
        if (args.includes('curl') && call) emit('out:data', `${JSON.stringify(planner[call])}\n200`);
        emit('close', 0);
      });
    };
    return {
      on: listen(''), stdout: { on: listen('out:') }, stderr: { on: listen('err:') }, kill: async () => {},
      stdin: { write: async (text: string) => void (input += text), end },
    };
  };
  const nothing = async () => {};
  const desktop = {
    fs: {
      readFile: async (path: string) => {
        const found = files[path.split('/').pop()!];
        if (!found) throw new Error('ENOENT');
        return JSON.stringify(found);
      },
      writeFile: nothing, appendFile: nothing, mkdir: nothing, rename: nothing, rm: nothing, exists: async () => true,
    },
    os: { platform: async () => 'linux', homedir: async () => '/home/you', hostname: async () => 'laptop' },
    permissions: { state: async () => ({ 'full-access': 'granted' }), request: nothing, manage: nothing },
    app: { dock: { setIcon: nothing } },
    window: { setOptions: nothing, show: nothing },
    notification: { show: nothing },
    tray: { set: nothing },
    childProcess: { spawn, exec: async () => ({ code: 0, stdout: '', stderr: '' }) },
  };
  (window as any).claude = { use: async (what: string) => (what === 'db' ? { collection, doc } : what === 'desktop' ? desktop : null) };
}

const server = createServer(async (req, res) => {
  const path = normalize(new URL(req.url ?? '/', 'http://x').pathname);
  const file = join(boardDir, path === '/' ? 'index.html' : path);
  const body = await readFile(file).catch(() => null);
  res.writeHead(body ? 200 : 404, { 'content-type': TYPES[extname(file)] ?? 'text/plain' }).end(body ?? '');
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
    locale: 'en-US',
    timezoneId: 'UTC',
  });
  page.setDefaultTimeout(10_000);
  // tsx names the functions it compiles with a helper the page does not have.
  await page.addInitScript('globalThis.__name = (f) => f');
  await page.addInitScript(standIn as any, { db, files, planner } as any);
  await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  await page.locator('#rail').getByText('Export orders as CSV').click();
  await page.getByText('Nothing to change').waitFor();
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(outDir, 'tasks-board.png') });
  console.log('✓ tasks-board.png');

  await page.locator('#nav').getByText('Remote').click();
  await page.getByRole('button', { name: 'Reject' }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(outDir, 'tasks-board-remote.png') });
  console.log('✓ tasks-board-remote.png');
} finally {
  await browser.close();
  server.close();
}
