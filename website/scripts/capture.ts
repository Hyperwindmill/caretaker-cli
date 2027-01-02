/**
 * Regenerates website/public/screenshots/*.png from the real web GUI:
 * seeds a throwaway CARETAKER_HOME (seed.ts), starts `caretaker-cli web` on a
 * free port against it, drives the UI with Playwright, then stops the server
 * and deletes the home. Run by hand (`pnpm -F website screenshots`), never in CI.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeLlm } from './fake_llm.ts';
import { chromium, type Browser, type Page } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..');
const outDir = join(here, '..', 'public', 'screenshots');

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as { port: number }).port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForServer(url: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`server did not answer at ${url}`);
}

function startServer(home: string, port: number): ChildProcess {
  // Own process group, so the whole pnpm → tsx → node chain dies together.
  // stderr is inherited so a server that fails to boot says why instead of
  // surfacing as a 60 s timeout.
  // ponytail: POSIX only (process groups); the script is run by hand on Linux/macOS.
  return spawn('pnpm', ['-F', '@hyperwindmill/caretaker-cli', 'dev', 'web', '--port', String(port)], {
    cwd: repo,
    env: { ...process.env, CARETAKER_HOME: home },
    stdio: ['ignore', 'ignore', 'inherit'],
    detached: true,
  });
}

const settingsTab = (page: Page, name: string) =>
  page.locator('.settings-panel__tab-btn', { hasText: new RegExp(`^${name}$`) }).click();

async function openSettings(page: Page, tab: string): Promise<void> {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsTab(page, tab);
}

// In order: the last one leaves a chat waiting for an answer.
const shots: Record<string, (page: Page) => Promise<void>> = {
  async chat(page) {
    await page.getByRole('button', { name: 'Chat' }).first().click();
    await page.getByText('Why is /orders slow?').click();
    await page.getByText('p95 latency').waitFor();
  },
  async task(page) {
    await page.getByRole('button', { name: 'Projects', exact: true }).click();
    await page.getByText('Restore pagination on GET /orders').click();
    await page.getByText('Code review').waitFor();
  },
  async canvas(page) {
    await page.getByRole('button', { name: 'Chat' }).first().click();
    await page.getByText('Release 2.4 plan').click();
    await page.frameLocator('iframe').getByText('Open risk').waitFor();
  },
  async terminal(page) {
    await page.getByRole('button', { name: 'Chat' }).first().click();
    await page.getByText('Release 2.4 plan').click();
    await page.getByRole('button', { name: 'Open a tool' }).click();
    await page.getByRole('menuitem', { name: 'Terminal' }).click();
    await page.locator('.xterm-rows').waitFor();
    await page.waitForTimeout(1500);
    await page.keyboard.type("PS1='storefront $ '; clear\n");
    await page.keyboard.type('npm test\n');
    await page.getByText('14 tests passed').last().waitFor();
  },
  async 'agent-settings'(page) {
    await openSettings(page, 'Agents');
    await page.getByTitle('Edit agent').first().click();
    await page.getByText('Tools', { exact: false }).first().waitFor();
  },
  async 'provider-acp'(page) {
    await openSettings(page, 'Providers');
    await page.getByRole('button', { name: '+ Add Provider' }).click();
    await page.locator('select').first().selectOption('acp');
    await page.locator('select').nth(1).selectOption('claude-acp');
    await page.getByPlaceholder('e.g. Ollama, OpenRouter, ACP').fill('Claude (ACP)');
  },
  async 'project-form'(page) {
    await openSettings(page, 'Projects');
    await page.getByRole('button', { name: 'Edit project' }).first().click();
    await page.getByText('Bootstrap commands', { exact: false }).first().waitFor();
  },
  async services(page) {
    await openSettings(page, 'Services');
    await page.getByText('Daily repo digest').first().waitFor();
  },
  async voice(page) {
    await openSettings(page, 'Voice');
    // The endpoint lives in an input value, which getByText cannot see.
    await page.locator('input').first().waitFor();
    await page.waitForTimeout(800);
  },
  async supervisor(page) {
    await page.getByRole('button', { name: 'Chat' }).first().click();
    await page.getByText('Rename the image loader').click();
    await page.locator('select').filter({ hasText: 'Supervisor' }).last().selectOption({ label: 'Supervisor' });
    await page.locator('textarea').fill('The checkout test fails after the rename. Fix it and commit.');
    await page.getByRole('button', { name: 'Send' }).click();
    await page.getByText('Run once').waitFor({ timeout: 60_000 });
    await page.mouse.move(900, 20);
  },
};

async function main(): Promise<void> {
  const home = await mkdtemp(join(tmpdir(), 'ct-shots-'));
  let server: ChildProcess | undefined;
  let browser: Browser | undefined;
  let llm: Awaited<ReturnType<typeof startFakeLlm>> | undefined;
  // Everything that can fail sits inside the try, so the detached server
  // group and the temp home never outlive the script — Ctrl+C included.
  const cleanup = async () => {
    await browser?.close().catch(() => {});
    if (server?.pid) {
      try {
        process.kill(-server.pid, 'SIGTERM');
      } catch {
        // already gone
      }
      server = undefined;
    }
    llm?.close();
    await rm(home, { recursive: true, force: true });
  };
  process.once('SIGINT', () => void cleanup().then(() => process.exit(130)));
  try {
    process.env.CARETAKER_HOME = home;
    const { seed } = await import('./seed.ts');
    llm = await startFakeLlm();
    await seed(home, llm.url);

    const port = await freePort();
    server = startServer(home, port);
    const base = `http://127.0.0.1:${port}`;
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH,
      // Without it a canvas, a frame of its own process, is drawn at half its size.
      args: ['--force-device-scale-factor=2'],
    });
    await waitForServer(`${base}/api/projects`);
    await mkdir(outDir, { recursive: true });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      colorScheme: 'dark',
      locale: 'en-US',
      timezoneId: 'UTC',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    await page.goto(base);
    await page.getByText('Why is /orders slow?').waitFor({ timeout: 30_000 });
    // The seeded folders do not exist on this machine.
    await page.addStyleTag({
      content: '.app__sidebar-folder--missing, .app__sidebar-folder--missing * { opacity: 1 !important; text-decoration: none !important; }',
    });
    const only = process.argv.slice(2);
    for (const [name, open] of Object.entries(shots)) {
      if (only.length && !only.includes(name)) continue;
      await open(page);
      await page.waitForTimeout(400); // let transitions settle
      await page.screenshot({ path: join(outDir, `${name}.png`) });
      console.log(`✓ ${name}.png`);
    }
  } finally {
    await cleanup();
  }
}

await main();
