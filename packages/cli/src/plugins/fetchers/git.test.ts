import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import type { GitHttpRequest, GitHttpResponse, HttpClient } from 'isomorphic-git';
import {
  fetchGit,
  __setGitClient,
  redirectAwareHttp,
  symlinkFallbackFs,
  type GitClient,
} from './git.js';
import { encrypt } from '../../lib/encryption.js';

afterEach(() => __setGitClient(null));

interface RecordedCall {
  op: string;
  args: Record<string, unknown>;
}

function makeMock(opts: { sha?: string; cloneThrows?: Error; fetchThrows?: Error } = {}) {
  const calls: RecordedCall[] = [];
  const sha = opts.sha ?? 'a'.repeat(40);
  const client: GitClient = {
    async clone(args) {
      calls.push({ op: 'clone', args: args as unknown as Record<string, unknown> });
      if (opts.cloneThrows) throw opts.cloneThrows;
    },
    async fetch(args) {
      calls.push({ op: 'fetch', args: args as unknown as Record<string, unknown> });
      if (opts.fetchThrows) throw opts.fetchThrows;
      return {};
    },
    async checkout(args) {
      calls.push({ op: 'checkout', args: args as unknown as Record<string, unknown> });
    },
    async resolveRef(args) {
      calls.push({ op: 'resolveRef', args: args as unknown as Record<string, unknown> });
      return sha;
    },
    async writeRef(args) {
      calls.push({ op: 'writeRef', args: args as unknown as Record<string, unknown> });
    },
    async currentBranch(args) {
      calls.push({ op: 'currentBranch', args: args as unknown as Record<string, unknown> });
      return 'main';
    },
  };
  return { client, calls, sha };
}

test('fetchGit clones when cache has no .git', async () => {
  const cache = mkdtempSync(path.join(tmpdir(), 'plug-cache-'));
  rmSync(cache, { recursive: true, force: true });
  try {
    const { client, calls, sha } = makeMock();
    __setGitClient(client);

    const result = await fetchGit(
      { url: 'https://example.com/x.git', ref: null, authToken: null },
      cache,
    );

    assert.equal(result.root, cache);
    assert.equal(result.sha, sha);
    assert.equal(calls[0].op, 'clone');
    assert.equal(calls[0].args.url, 'https://example.com/x.git');
    assert.equal(calls[0].args.depth, 1);
    assert.equal(calls[0].args.singleBranch, true);
    assert.equal(calls[0].args.dir, cache);
    assert.equal(calls[0].args.onAuth, undefined);
    assert.equal(calls[0].args.ref, undefined);
    const last = calls[calls.length - 1];
    assert.equal(last.op, 'resolveRef');
    assert.equal(last.args.ref, 'HEAD');
    assert.ok(!calls.some((c) => c.op === 'fetch'));
    assert.ok(!calls.some((c) => c.op === 'checkout'));
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
});

test('fetchGit fetches and checks out when cache has .git', async () => {
  const cache = mkdtempSync(path.join(tmpdir(), 'plug-cache-'));
  mkdirSync(path.join(cache, '.git'), { recursive: true });
  try {
    const { client, calls, sha } = makeMock();
    __setGitClient(client);

    const result = await fetchGit(
      { url: 'https://example.com/x.git', ref: 'develop', authToken: null },
      cache,
    );

    assert.equal(result.sha, sha);
    assert.equal(calls[0].op, 'fetch');
    assert.equal(calls[0].args.url, 'https://example.com/x.git');
    assert.equal(calls[0].args.ref, 'develop');
    assert.equal(calls[0].args.depth, 1);
    assert.equal(calls[0].args.singleBranch, true);

    const checkout = calls.find((c) => c.op === 'checkout');
    assert.ok(checkout, 'checkout should be called');
    assert.equal(checkout.args.ref, 'develop');
    assert.equal(checkout.args.force, true);

    assert.ok(!calls.some((c) => c.op === 'clone'));
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
});

test('fetchGit returns the sha resolved from HEAD', async () => {
  const cache = mkdtempSync(path.join(tmpdir(), 'plug-cache-'));
  rmSync(cache, { recursive: true, force: true });
  try {
    const expectedSha = '1234567890abcdef1234567890abcdef12345678';
    const { client } = makeMock({ sha: expectedSha });
    __setGitClient(client);

    const result = await fetchGit(
      { url: 'https://example.com/x.git', ref: null, authToken: null },
      cache,
    );

    assert.equal(result.sha, expectedSha);
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
});

test('fetchGit auth: plaintext token produces onAuth with x-access-token', async () => {
  const cache = mkdtempSync(path.join(tmpdir(), 'plug-cache-'));
  rmSync(cache, { recursive: true, force: true });
  try {
    const { client, calls } = makeMock();
    __setGitClient(client);

    await fetchGit(
      { url: 'https://example.com/x.git', ref: null, authToken: 'ghp_plaintexttoken' },
      cache,
    );

    const cloneCall = calls.find((c) => c.op === 'clone');
    assert.ok(cloneCall);
    const onAuth = cloneCall.args.onAuth as
      | undefined
      | (() => { username: string; password: string });
    assert.equal(typeof onAuth, 'function');
    const auth = onAuth!();
    assert.equal(auth.username, 'x-access-token');
    assert.equal(auth.password, 'ghp_plaintexttoken');
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
});

test('fetchGit auth: encrypted blob is decrypted in onAuth', async () => {
  const cache = mkdtempSync(path.join(tmpdir(), 'plug-cache-'));
  rmSync(cache, { recursive: true, force: true });
  try {
    const plaintext = 'secret-token-value';
    const blob = encrypt(plaintext);

    const { client, calls } = makeMock();
    __setGitClient(client);

    await fetchGit({ url: 'https://example.com/x.git', ref: null, authToken: blob }, cache);

    const cloneCall = calls.find((c) => c.op === 'clone');
    assert.ok(cloneCall);
    const onAuth = cloneCall.args.onAuth as
      | undefined
      | (() => { username: string; password: string });
    assert.equal(typeof onAuth, 'function');
    const auth = onAuth!();
    assert.equal(auth.username, 'x-access-token');
    assert.equal(auth.password, plaintext);
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
});

test('fetchGit auth: a token encrypted several times (older edit bug) is fully decrypted', async () => {
  const cache = mkdtempSync(path.join(tmpdir(), 'plug-cache-'));
  rmSync(cache, { recursive: true, force: true });
  try {
    const plaintext = 'secret-token-value';
    const blob = encrypt(encrypt(encrypt(plaintext)));

    const { client, calls } = makeMock();
    __setGitClient(client);

    await fetchGit({ url: 'https://example.com/x.git', ref: null, authToken: blob }, cache);

    const cloneCall = calls.find((c) => c.op === 'clone');
    assert.ok(cloneCall);
    const onAuth = cloneCall.args.onAuth as () => { username: string; password: string };
    assert.equal(onAuth().password, plaintext);
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
});

test('fetchGit propagates errors from clone', async () => {
  const cache = mkdtempSync(path.join(tmpdir(), 'plug-cache-'));
  rmSync(cache, { recursive: true, force: true });
  try {
    const { client } = makeMock({ cloneThrows: new Error('boom') });
    __setGitClient(client);

    await assert.rejects(
      fetchGit({ url: 'https://example.com/x.git', ref: null, authToken: null }, cache),
      /boom/,
    );
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
});

test('fetchGit reclones when in-place update fails (Windows self-heal)', async () => {
  const cache = mkdtempSync(path.join(tmpdir(), 'plug-cache-'));
  mkdirSync(path.join(cache, '.git'), { recursive: true });
  try {
    const { client, calls, sha } = makeMock({ fetchThrows: new Error('CheckoutConflictError') });
    __setGitClient(client);

    const result = await fetchGit(
      { url: 'https://example.com/x.git', ref: null, authToken: null },
      cache,
    );

    // fetch was attempted, threw, then the cache was reclone'd from scratch.
    assert.ok(calls.some((c) => c.op === 'fetch'));
    assert.ok(calls.some((c) => c.op === 'clone'));
    assert.equal(result.sha, sha);
    assert.equal(result.root, cache);
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
});

test('symlinkFallbackFs writes a plain file when the OS refuses symlinks (Windows)', async () => {
  const writes: Array<{ path: string; data: string }> = [];
  let symlinkCalls = 0;
  const fakeBase = {
    promises: {
      async symlink() {
        symlinkCalls++;
        const err = new Error('EPERM') as NodeJS.ErrnoException;
        err.code = 'EPERM';
        throw err;
      },
      async writeFile(p: unknown, data: unknown) {
        writes.push({ path: String(p), data: String(data) });
      },
    },
  } as unknown as typeof import('node:fs');

  const wrapped = symlinkFallbackFs(fakeBase);
  // isomorphic-git calls symlink(targetText, linkPath) with no type argument.
  await wrapped.promises.symlink('AGENTS.md', '/repo/CLAUDE.md');

  assert.equal(symlinkCalls, 1);
  assert.deepEqual(writes, [{ path: '/repo/CLAUDE.md', data: 'AGENTS.md' }]);
});

test('symlinkFallbackFs prefers a real symlink where the OS permits it', async () => {
  let symlinkCalls = 0;
  let writeCalls = 0;
  const fakeBase = {
    promises: {
      async symlink() {
        symlinkCalls++;
      },
      async writeFile() {
        writeCalls++;
      },
    },
  } as unknown as typeof import('node:fs');

  const wrapped = symlinkFallbackFs(fakeBase);
  await wrapped.promises.symlink('AGENTS.md', '/repo/CLAUDE.md');

  assert.equal(symlinkCalls, 1);
  assert.equal(writeCalls, 0);
});

test('symlinkFallbackFs propagates non-permission symlink errors', async () => {
  const fakeBase = {
    promises: {
      async symlink() {
        const err = new Error('ENOSPC') as NodeJS.ErrnoException;
        err.code = 'ENOSPC';
        throw err;
      },
      async writeFile() {
        throw new Error('writeFile should not be called on a non-permission error');
      },
    },
  } as unknown as typeof import('node:fs');

  const wrapped = symlinkFallbackFs(fakeBase);
  await assert.rejects(wrapped.promises.symlink('AGENTS.md', '/repo/CLAUDE.md'), /ENOSPC/);
});

test('symlinkFallbackFs is enumerable-promises shaped for isomorphic-git', () => {
  const wrapped = symlinkFallbackFs();
  const desc = Object.getOwnPropertyDescriptor(wrapped, 'promises');
  assert.ok(desc?.enumerable, 'isomorphic-git binds fs.promises only when it is an enumerable own prop');
  assert.equal(typeof wrapped.promises.symlink, 'function');
  assert.equal(typeof wrapped.promises.writeFile, 'function');
});

test('fetchGit on existing cache with ref:null uses currentBranch for checkout', async () => {
  const cache = mkdtempSync(path.join(tmpdir(), 'plug-cache-'));
  mkdirSync(path.join(cache, '.git'), { recursive: true });
  const { client, calls } = makeMock();
  __setGitClient(client);
  await fetchGit({ url: 'https://example/x.git', ref: null, authToken: null }, cache);
  assert.equal(
    calls.find((c) => c.op === 'clone'),
    undefined,
  );
  assert.ok(calls.some((c) => c.op === 'fetch'));
  const cb = calls.find((c) => c.op === 'currentBranch');
  assert.ok(cb, 'currentBranch should be queried when ref is null on update');
  const co = calls.find((c) => c.op === 'checkout');
  assert.ok(co);
  assert.equal(co.args.ref, 'main');
  rmSync(cache, { recursive: true, force: true });
});

// A fake transport that records every request URL. isomorphic-git's node
// client follows redirects without telling us where it landed, so the
// redirect is discovered by the `probe` passed to redirectAwareHttp.
function fakeHttp() {
  const urls: string[] = [];
  const client: HttpClient = {
    async request(req: GitHttpRequest): Promise<GitHttpResponse> {
      urls.push(req.url);
      return { url: '', headers: {}, statusCode: 200, statusMessage: 'OK' };
    },
  };
  return { client, urls };
}

const ORIGINAL = 'https://gitlab.example.com/group/repo';
const DISCOVER = '/info/refs?service=git-upload-pack';

async function cloneLike(http: HttpClient) {
  await http.request({ url: ORIGINAL + DISCOVER });
  await http.request({ url: ORIGINAL + '/git-upload-pack', method: 'POST' });
}

test('redirectAwareHttp: a same-origin redirect of the discovery is used for every request', async () => {
  const { client, urls } = fakeHttp();
  await cloneLike(redirectAwareHttp(client, async () => ORIGINAL + '.git' + DISCOVER));
  assert.deepEqual(urls, [ORIGINAL + '.git' + DISCOVER, ORIGINAL + '.git/git-upload-pack']);
});

test('redirectAwareHttp: a relative Location is resolved against the discovery URL', async () => {
  const { client, urls } = fakeHttp();
  await cloneLike(redirectAwareHttp(client, async () => '/group/repo.git' + DISCOVER));
  assert.equal(urls[1], ORIGINAL + '.git/git-upload-pack');
});

test('redirectAwareHttp: a cross-origin redirect is ignored', async () => {
  const { client, urls } = fakeHttp();
  await cloneLike(
    redirectAwareHttp(client, async () => 'https://other.example.net/group/repo.git' + DISCOVER),
  );
  assert.deepEqual(urls, [ORIGINAL + DISCOVER, ORIGINAL + '/git-upload-pack']);
});

test('redirectAwareHttp: no redirect or a failing probe leaves URLs untouched', async () => {
  for (const probe of [async () => null, async () => Promise.reject(new Error('offline'))]) {
    const { client, urls } = fakeHttp();
    await cloneLike(redirectAwareHttp(client, probe));
    assert.deepEqual(urls, [ORIGINAL + DISCOVER, ORIGINAL + '/git-upload-pack']);
  }
});

test('redirectAwareHttp: probes once per transport, never with credentials', async () => {
  const { client } = fakeHttp();
  const probed: string[] = [];
  const http = redirectAwareHttp(client, async (url) => {
    probed.push(url);
    return null;
  });
  await http.request({ url: ORIGINAL + DISCOVER, headers: { authorization: 'Basic secret' } });
  await http.request({ url: ORIGINAL + DISCOVER, headers: { authorization: 'Basic secret' } });
  assert.deepEqual(probed, [ORIGINAL + DISCOVER]);
});

test('fetchGit hands isomorphic-git a redirect-aware transport', async () => {
  const cache = mkdtempSync(path.join(tmpdir(), 'plug-cache-'));
  rmSync(cache, { recursive: true, force: true });
  try {
    const { client, calls } = makeMock();
    __setGitClient(client);
    await fetchGit({ url: 'https://example.com/x', ref: null, authToken: null }, cache);
    const cloneCall = calls.find((c) => c.op === 'clone');
    assert.ok(cloneCall);
    const { default: rawHttp } = await import('isomorphic-git/http/node');
    assert.notEqual(cloneCall.args.http, rawHttp);
    assert.equal(typeof (cloneCall.args.http as HttpClient).request, 'function');
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
});

/** A real repository served over HTTP, the only transport isomorphic-git has. */
async function servedRepo() {
  const dir = mkdtempSync(path.join(tmpdir(), 'plug-remote-'));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  git('init', '-q', '-b', 'main');

  const server = createServer((req, res) => {
    const discovery = req.url?.endsWith('/info/refs?service=git-upload-pack');
    const kind = discovery ? 'advertisement' : 'result';
    res.setHeader('content-type', `application/x-git-upload-pack-${kind}`);
    if (discovery) res.write('001e# service=git-upload-pack\n0000');
    const args = ['upload-pack', '--stateless-rpc', dir];
    if (discovery) args.splice(2, 0, '--advertise-refs');
    const child = spawn('git', args, { stdio: ['pipe', 'pipe', 'ignore'] });
    req.pipe(child.stdin);
    child.stdout.pipe(res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/repo.git`,
    git,
    /** Commit exactly these files and return the new sha. */
    commit(files: Record<string, string>, ...flags: string[]): string {
      git('rm', '-rq', '--ignore-unmatch', '.');
      for (const [name, content] of Object.entries(files)) {
        writeFileSync(path.join(dir, name), content);
      }
      git('add', '-A');
      git('commit', '-q', '-m', 'c', ...flags);
      return git('rev-parse', 'HEAD');
    },
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

for (const ref of [null, 'main', 'refs/heads/main']) {
  test(`fetchGit follows a real repository that moves on (ref: ${ref})`, async () => {
    const remote = await servedRepo();
    const cache = mkdtempSync(path.join(tmpdir(), 'plug-cache-'));
    const sync = () => fetchGit({ url: remote.url, ref, authToken: null }, cache);
    const read = (name: string) => readFileSync(path.join(cache, name), 'utf8');
    try {
      const first = remote.commit({ 'a.txt': 'one', 'gone.txt': 'x' });
      assert.equal((await sync()).sha, first);
      // Untracked: it survives an update in place, not a new clone.
      writeFileSync(path.join(cache, '.git', 'same-clone'), '');

      const second = remote.commit({ 'a.txt': 'two, longer', 'new.txt': 'y' });
      assert.equal((await sync()).sha, second);
      assert.equal(read('a.txt'), 'two, longer');
      assert.equal(read('new.txt'), 'y');
      assert.equal(existsSync(path.join(cache, 'gone.txt')), false);

      // Nothing new: same commit, no error.
      assert.equal((await sync()).sha, second);

      // History rewritten on the remote.
      const rewritten = remote.commit({ 'a.txt': 'three' }, '--amend');
      assert.equal((await sync()).sha, rewritten);
      assert.equal(read('a.txt'), 'three');

      assert.ok(existsSync(path.join(cache, '.git', 'same-clone')), 'updated in place');
    } finally {
      await remote.close();
      rmSync(cache, { recursive: true, force: true });
    }
  });
}

test('fetchGit returns to a branch that moved on while another was in use', async () => {
  const remote = await servedRepo();
  const cache = mkdtempSync(path.join(tmpdir(), 'plug-cache-'));
  const sync = (ref: string) => fetchGit({ url: remote.url, ref, authToken: null }, cache);
  try {
    const main = remote.commit({ 'a.txt': 'main' });
    remote.git('checkout', '-q', '-b', 'develop');
    const develop = remote.commit({ 'a.txt': 'develop' });
    assert.equal((await sync('main')).sha, main);
    assert.equal((await sync('develop')).sha, develop);

    remote.git('checkout', '-q', 'main');
    const newer = remote.commit({ 'a.txt': 'main again' });
    assert.equal((await sync('main')).sha, newer);
    assert.equal(readFileSync(path.join(cache, 'a.txt'), 'utf8'), 'main again');
  } finally {
    await remote.close();
    rmSync(cache, { recursive: true, force: true });
  }
});

test('fetchGit syncs a tag again without making a branch of it', async () => {
  const remote = await servedRepo();
  const cache = mkdtempSync(path.join(tmpdir(), 'plug-cache-'));
  const sync = () => fetchGit({ url: remote.url, ref: 'v1', authToken: null }, cache);
  try {
    const tagged = remote.commit({ 'a.txt': 'one' });
    remote.git('tag', 'v1');
    assert.equal((await sync()).sha, tagged);
    remote.commit({ 'a.txt': 'two' });
    assert.equal((await sync()).sha, tagged);
    assert.equal(existsSync(path.join(cache, '.git', 'refs', 'heads', 'v1')), false);
  } finally {
    await remote.close();
    rmSync(cache, { recursive: true, force: true });
  }
});
