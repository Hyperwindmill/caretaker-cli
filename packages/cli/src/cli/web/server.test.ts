import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path, { join } from 'node:path';
const tempHome = mkdtempSync(path.join(tmpdir(), 'ct-server-'));
process.env.CARETAKER_HOME = tempHome;

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './server.js';
import { addTaskMessage } from '../../store/db.js';
import { createTask, getTaskById, runQuery } from '../../store/db.js';import { saveConfig } from '../../store/json.js';
import { ensureWorktree } from '../../lib/task_git.js';
import { mkdtemp, mkdir, rm, writeFile, readFile, stat } from 'node:fs/promises';
import { PROJECT_FILE_REL, serializeProjectFile } from '../../lib/project_file.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const g = (cwd: string, args: string[]) => exec('git', args, { cwd });

after(() => {
  rmSync(tempHome, { recursive: true, force: true });
});

describe('createApp', () => {
  test('createApp serves the project routes without binding a port', async () => {
    const app = createApp({ webPort: 0, host: '127.0.0.1' });
    const res = await app.request('/api/projects');
    assert.equal(res.status, 200);
  });
});

describe('PUT /api/ui-state', () => {
  const app = createApp({ webPort: 0, host: '127.0.0.1' });
  const put = (body: unknown) =>
    app.request('/api/ui-state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  test('each key is saved without touching the other', async () => {
    await put({ lastProjectId: 'acme' });
    await put({ collapsedSessionGroups: ['older'] });
    assert.deepEqual(await (await app.request('/api/ui-state')).json(), {
      lastProjectId: 'acme',
      collapsedSessionGroups: ['older'],
    });
    assert.deepEqual(await (await put({ lastProjectId: null })).json(), { collapsedSessionGroups: ['older'] });
    assert.deepEqual(await (await put({ collapsedSessionGroups: [] })).json(), { collapsedSessionGroups: [] });
  });

  test('saves whether thinking blocks start open, false included', async () => {
    assert.equal(((await (await put({ thinkingOpen: false })).json()) as any).thinkingOpen, false);
    assert.equal(((await (await put({ collapsedSessionGroups: [] })).json()) as any).thinkingOpen, false);
    assert.equal((await put({ thinkingOpen: 'no' })).status, 400);
    assert.equal(((await (await put({ chatPanelOpen: false })).json()) as any).chatPanelOpen, false);
    assert.equal((await put({ chatPanelOpen: 'no' })).status, 400);
  });

  test('pins one conversation at a time', async () => {
    const pin = (body: unknown) => app.request('/api/ui-state/pin', { method: 'POST', body: JSON.stringify(body) });
    const pins = async () => ((await (await app.request('/api/ui-state')).json()) as any).pinnedSessions;
    assert.equal((await pin({ agentId: 'dev', sessionId: 'a', pinned: true })).status, 204);
    await pin({ agentId: 'dev', sessionId: 'b', pinned: true });
    await pin({ agentId: 'dev', sessionId: 'b', pinned: true });
    assert.deepEqual(await pins(), ['dev/a', 'dev/b']);
    await pin({ agentId: 'dev', sessionId: 'a', pinned: false });
    assert.deepEqual(await pins(), ['dev/b']);
    assert.equal((await pin({ agentId: 'dev' })).status, 400);
  });

  test('keeps how the chats are grouped and ordered', async () => {
    await put({ groupChatsByProject: false });
    const saved = (await (await put({ chatProjectOrder: 'name' })).json()) as any;
    assert.equal(saved.groupChatsByProject, false);
    assert.equal(saved.chatProjectOrder, 'name');
    assert.equal((await put({ groupChatsByProject: 'no' })).status, 400);
    assert.equal((await put({ chatProjectOrder: 'size' })).status, 400);
  });

  test('refuses groups that are not strings', async () => {
    assert.equal((await put({ collapsedSessionGroups: 'older' })).status, 400);
    assert.equal((await put({ collapsedSessionGroups: [1] })).status, 400);
  });
});

describe('GET /api/tasks/:id/messages paging', () => {
  const app = createApp({ webPort: 0, host: '127.0.0.1' });
  const get = async (query = '') => {
    const res = await app.request(`/api/tasks/acme-1/messages${query}`);
    return { status: res.status, body: (await res.json()) as any };
  };

  test('after + limit page through the thread oldest first, never mixing tasks', async () => {
    for (let i = 1; i <= 5; i++) {
      await addTaskMessage({ taskId: 'acme-1', role: 'assistant', messageType: 'chat', content: `m${i}` });
      if (i === 2) await addTaskMessage({ taskId: 'other-1', role: 'assistant', messageType: 'chat', content: 'x' });
    }

    const all = await get();
    assert.equal(all.status, 200);
    assert.deepEqual(all.body.map((m: any) => m.content), ['m1', 'm2', 'm3', 'm4', 'm5']);

    const pages: string[][] = [];
    let cursor: number | undefined;
    for (let guard = 0; guard < 10; guard++) {
      const page = await get(`?limit=2${cursor === undefined ? '' : `&after=${cursor}`}`);
      assert.equal(page.status, 200);
      if (page.body.length === 0) break;
      pages.push(page.body.map((m: any) => m.content));
      cursor = page.body[page.body.length - 1].id;
    }
    assert.deepEqual(pages, [['m1', 'm2'], ['m3', 'm4'], ['m5']]);

    const tail = await get(`?after=${all.body[1].id}`);
    assert.deepEqual(tail.body.map((m: any) => m.content), ['m3', 'm4', 'm5']);
  });

  test('malformed after or limit is a 400, not a silent full thread', async () => {
    for (const q of ['?after=abc', '?after=-1', '?after=1.5', '?limit=0', '?limit=501', '?limit=x']) {
      assert.equal((await get(q)).status, 400, q);
    }
  });
});

describe('GET /api/tasks', () => {
  test("lists every project's tasks, archived ones only on request", async () => {
    const app = createApp({ webPort: 0, host: '127.0.0.1' });
    const make = (projectId: string) =>
      createTask({ projectId, title: 't', objective: '', checklist: [], status: 'draft' } as any);
    const ids = [(await make('all-a')).id, (await make('all-b')).id];
    const archived = (await make('all-b')).id;
    await app.request(`/api/tasks/${archived}/archive`, { method: 'POST' });

    const list = async (query = '') => {
      const res = await app.request(`/api/tasks${query}`);
      assert.equal(res.status, 200);
      return ((await res.json()) as any[]).map((t) => t.id).filter((id) => id.startsWith('all-')).sort();
    };
    assert.deepEqual(await list(), ids);
    assert.deepEqual(await list('?archived=true'), [...ids, archived].sort());
  });
});

describe('GET /api/projects/:id/tasks paging', () => {
  const app = createApp({ webPort: 0, host: '127.0.0.1' });
  const post = (url: string, body: unknown) =>
    app.request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const list = async (query = '') => {
    const res = await app.request(`/api/projects/pager/tasks${query}`);
    return { status: res.status, body: (await res.json()) as any };
  };

  test('after (a seq) + limit page through the tasks in seq order', async () => {
    assert.equal((await post('/api/projects', { id: 'pager', name: 'Pager' })).status, 200);
    for (let i = 1; i <= 5; i++) {
      assert.equal((await post('/api/projects/pager/tasks', { title: `t${i}`, objective: 'o' })).status, 200);
    }
    assert.equal((await list()).body.length, 5);

    const pages: string[][] = [];
    let cursor: number | undefined;
    for (let guard = 0; guard < 10; guard++) {
      const page = await list(`?limit=2${cursor === undefined ? '' : `&after=${cursor}`}`);
      assert.equal(page.status, 200);
      if (page.body.length === 0) break;
      pages.push(page.body.map((t: any) => t.title));
      cursor = page.body[page.body.length - 1].seq;
    }
    assert.deepEqual(pages, [['t1', 't2'], ['t3', 't4'], ['t5']]);
  });

  test('malformed after or limit is a 400', async () => {
    for (const q of ['?after=abc', '?after=-1', '?limit=0', '?limit=501']) {
      assert.equal((await list(q)).status, 400, q);
    }
  });
});

describe('POST /api/tasks/:id/discard-worktree and DELETE /api/tasks/:id run teardownCommands', () => {
  const app = createApp({ webPort: 0, host: '127.0.0.1' });
  const post = (url: string, body?: unknown) =>
    app.request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const del = (url: string) => app.request(url, { method: 'DELETE' });

  async function makeFixture(name: string, extraProject: Record<string, unknown> = {}) {
    const repo = await mkdtemp(join(tmpdir(), 'ct-td-repo-'));
    await g(repo, ['init', '-q', '-b', 'main']);
    await g(repo, ['config', 'user.email', 'test@example.com']);
    await g(repo, ['config', 'user.name', 'Test']);
    await writeFile(join(repo, 'README.md'), '# repo\n');
    await g(repo, ['add', '-A']);
    await g(repo, ['commit', '-q', '-m', 'init']);
    const markerDir = await mkdtemp(join(tmpdir(), 'ct-td-marker-'));
    const marker = join(markerDir, 'teardown.log');
    const projectId = `td${name}`;
    await saveConfig({
      port: 17777,
      providers: [],
      projects: [
        {
          id: projectId,
          name: 'P',
          description: '',
          workingDir: repo,
          agentId: 'a',
          active: true,
          teardownCommands: [`echo run >> ${marker}`, 'exit 7', `pwd >> ${marker}`],
          ...extraProject,
        },
      ],
    });
    const { branch, worktreePath } = await ensureWorktree(repo, `${projectId}-1`, 'Tear the Down!');
    await createTask({
      projectId,
      title: 'Tear the Down!',
      objective: 'o',
      checklist: [],
      status: 'active',
      blockedReason: null,
      noProgressCount: 0,
      maxNoProgress: 5,
      lockedAt: null,
      worktreePath,
      branch,
    });
    return { repo, markerDir, marker, worktreePath, branch, projectId, taskId: `${projectId}-1` };
  }

  const branchExists = async (repo: string, branch: string) => {
    try {
      await g(repo, ['rev-parse', '--verify', `refs/heads/${branch}`]);
      return true;
    } catch {
      return false;
    }
  };

  /** Marker: exactly one `run` line then the worktree pwd — proves once, in
   *  order, in the right cwd. */
  const assertMarker = async (marker: string, worktreePath: string) => {
    const content = await readFile(marker, 'utf8');
    const lines = content.split('\n').filter(Boolean);
    assert.equal(lines.filter((l) => l === 'run').length, 1, content);
    assert.equal(lines.length, 2, content);
    assert.ok(lines[1].startsWith(worktreePath), content);
  };

  test('discard: teardown runs once in order, worktree removed, branch kept, failure noted', async () => {
    const f = await makeFixture('disc');
    try {
      const res = await post(`/api/tasks/${f.taskId}/discard-worktree`);
      assert.equal(res.status, 200);
      await assertMarker(f.marker, f.worktreePath);
      await assert.rejects(() => stat(f.worktreePath));
      assert.ok(await branchExists(f.repo, f.branch));
      const task = await getTaskById(f.taskId);
      assert.equal(task!.worktreePath, null);
      const msgs = (await runQuery(`SELECT * FROM task_messages WHERE taskId = '${f.taskId}'`)) as any[];
      const sys = msgs.find((m) => m.messageType === 'system');
      assert.ok(sys, 'expected a system message');
      assert.ok(sys.content.includes('exit 7'), sys.content);
    } finally {
      await rm(f.repo, { recursive: true, force: true });
      await rm(f.markerDir, { recursive: true, force: true });
    }
  });

  test('discard aborted by a failed push runs no teardown and keeps the worktree', async () => {
    // repositoryUrl points at a non-existent local path: the gating push fails,
    // the discard aborts before the beforeRemove hook, the worktree survives.
    const f = await makeFixture('pushfail', { repositoryUrl: join(tmpdir(), 'nope.git') });
    try {
      const res = await post(`/api/tasks/${f.taskId}/discard-worktree`);
      assert.equal(res.status, 500);
      assert.ok((await res.text()).includes('Discard aborted'));
      await assert.rejects(() => stat(f.marker), 'teardown must not run when the push fails');
      await stat(f.worktreePath); // still there
      assert.ok(await branchExists(f.repo, f.branch));
    } finally {
      await rm(f.repo, { recursive: true, force: true });
      await rm(f.markerDir, { recursive: true, force: true });
    }
  });

  test('delete: teardown runs exactly once (push failure cannot double-run it), worktree removed', async () => {
    // repositoryUrl points at a non-existent path: the first discardWorktree
    // (with push) fails and the endpoint retries without push — teardown must
    // have run exactly once, before either attempt, and never again.
    const f = await makeFixture('del', { repositoryUrl: join(tmpdir(), 'nope.git') });
    try {
      const res = await del(`/api/tasks/${f.taskId}`);
      assert.equal(res.status, 200);
      await assertMarker(f.marker, f.worktreePath);
      await assert.rejects(() => stat(f.worktreePath));
      assert.ok(await branchExists(f.repo, f.branch));
      assert.equal(await getTaskById(f.taskId), null);
    } finally {
      await rm(f.repo, { recursive: true, force: true });
      await rm(f.markerDir, { recursive: true, force: true });
    }
  });
});

describe('project file routes', () => {
  const app = createApp({ webPort: 0, host: '127.0.0.1' });
  const inspect = async (query: string) => {
    const res = await app.request(`/api/projects/inspect${query}`);
    return { status: res.status, body: (await res.json()) as any };
  };
  const writeFileRoute = (body: unknown) =>
    app.request('/api/projects/project-file', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const putFile = async (dir: string, text: string) => {
    await mkdir(join(dir, '.caretaker'), { recursive: true });
    await writeFile(join(dir, PROJECT_FILE_REL), text);
  };

  test('inspect on a missing directory answers 200 with nothing found', async () => {
    const r = await inspect(`?dir=${encodeURIComponent(join(tmpdir(), 'ct-nope-' + Date.now()))}`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { remote: null, projectFile: null, isRepo: false });
  });

  test('inspect rejects a relative or missing dir', async () => {
    assert.equal((await inspect('?dir=relative/path')).status, 400);
    assert.equal((await inspect('')).status, 400);
  });

  test('inspect returns the normalised origin and the parsed file', async () => {
    const repo = await mkdtemp(join(tmpdir(), 'ct-inspect-'));
    try {
      await g(repo, ['init', '-q']);
      await g(repo, ['remote', 'add', 'origin', 'git@github.com:org/repo.git']);
      await putFile(repo, '{"bootstrapCommands":["pnpm i"],"reviewEnabled":false}');
      const r = await inspect(`?dir=${encodeURIComponent(repo)}`);
      assert.equal(r.status, 200);
      assert.equal(r.body.remote, 'https://github.com/org/repo.git');
      assert.deepEqual(r.body.projectFile, { bootstrapCommands: ['pnpm i'], reviewEnabled: false });
      assert.equal(r.body.differs, undefined);
      assert.equal(r.body.isRepo, true);
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  });

  test('inspect reports an invalid file instead of importing it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ct-inspect-'));
    try {
      await putFile(dir, '{');
      const r = await inspect(`?dir=${encodeURIComponent(dir)}`);
      assert.equal(r.status, 200);
      assert.equal(r.body.projectFile, null);
      assert.match(r.body.projectFileError, /JSON/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('inspect with projectId says whether the file differs from the stored project', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ct-inspect-'));
    try {
      await saveConfig({
        projects: [
          { id: 'pf', name: 'pf', description: '', workingDir: dir, agentId: 'a', active: true, bootstrapCommands: ['pnpm i'] },
        ],
      } as any);
      await putFile(dir, '{"bootstrapCommands":["pnpm i"]}');
      assert.equal((await inspect(`?dir=${encodeURIComponent(dir)}&projectId=pf`)).body.differs, false);
      await putFile(dir, '{"bootstrapCommands":["npm ci"]}');
      assert.equal((await inspect(`?dir=${encodeURIComponent(dir)}&projectId=pf`)).body.differs, true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('POST project-file writes the serialised file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ct-pfwrite-'));
    try {
      await g(dir, ['init', '-q']);
      const settings = { bootstrapCommands: ['pnpm i'], maxRunSeconds: 600, sddEnabled: false };
      const res = await writeFileRoute({ dir, settings });
      assert.equal(res.status, 200);
      assert.equal(await readFile(join(dir, PROJECT_FILE_REL), 'utf8'), serializeProjectFile(settings));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('POST project-file refuses a directory that is not a git repository', async () => {
    // An empty folder chosen as a remote-backed clone target must stay empty:
    // writing into it would make the clone refuse the directory.
    const dir = await mkdtemp(join(tmpdir(), 'ct-pfwrite-'));
    try {
      const res = await writeFileRoute({ dir, settings: { bootstrapCommands: ['x'] } });
      assert.equal(res.status, 400);
      assert.match(((await res.json()) as any).error, /git/);
      await assert.rejects(() => stat(join(dir, '.caretaker')));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('POST project-file refuses invalid settings and non-directories, writing nothing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ct-pfwrite-'));
    try {
      await g(dir, ['init', '-q']);
      const bad = await writeFileRoute({ dir, settings: { maxRunSeconds: -1 } });
      assert.equal(bad.status, 400);
      assert.match(((await bad.json()) as any).error, /maxRunSeconds/);
      await assert.rejects(() => stat(join(dir, PROJECT_FILE_REL)));
      const file = join(dir, 'a-file');
      await writeFile(file, 'x');
      assert.equal((await writeFileRoute({ dir: file, settings: {} })).status, 400);
      assert.equal((await writeFileRoute({ dir: 'relative', settings: {} })).status, 400);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
