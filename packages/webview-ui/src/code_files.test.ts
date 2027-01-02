import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CodeFiles, matchNames, pathInFolder } from './code_files.js';

test("an agent's path as one of the folder's", () => {
  assert.equal(pathInFolder('src/a.ts', '/p'), 'src/a.ts');
  assert.equal(pathInFolder('./src/../b.ts', '/p'), 'b.ts');
  assert.equal(pathInFolder('/p/src/a.ts', '/p'), 'src/a.ts');
  assert.equal(pathInFolder('/pp/a.ts', '/p'), null);
  assert.equal(pathInFolder('../a.ts', '/p'), null);
  assert.equal(pathInFolder('/p', '/p'), null);
  assert.equal(pathInFolder('c:\\P\\src\\a.ts', 'C:\\p'), 'src/a.ts');
  // A name may hold one elsewhere.
  assert.equal(pathInFolder('a\\b', '/p'), 'a\\b');
});

test('files are found by any part of the path, by their own name first', () => {
  const names = ['app/index/other.ts', 'src/my_index.ts', 'src/index.ts', 'index.html', 'README.md'];
  assert.deepEqual(matchNames(names, 'index'), ['index.html', 'src/index.ts', 'src/my_index.ts', 'app/index/other.ts']);
  assert.deepEqual(matchNames(names, 'SRC index'), ['src/index.ts', 'src/my_index.ts']);
  assert.deepEqual(matchNames(names, ' '), []);
});

/** A file open with a buffer that is not CodeMirror, over a server that answers `versions`. */
function opened(dirty: boolean) {
  const files = new CodeFiles('/api', '/p');
  let text = 'mine';
  const file = {
    path: 'a', dir: '/p', kind: 'text' as const, version: '1', dirty,
    buffer: { dirty: () => dirty, reload: (t: string) => ((text = t), true), toSave: () => ({ content: text, done: () => (dirty = false) }), compare() {}, close() {} } as never,
  };
  files.files.push(file);
  return { files, file, text: () => text };
}
function serve(answers: Record<string, { status?: number; body: object }>): void {
  globalThis.fetch = (async (url: string) => {
    const { status = 200, body } = answers[/\/api\/(\w+)/.exec(url)![1]];
    return new Response(JSON.stringify(body), { status });
  }) as never;
}

test('unsaved changes are never replaced by those of others', async () => {
  const { files, file, text } = opened(true);
  serve({ versions: { body: { versions: { a: '2' } } } });
  await files.check(false);
  assert.equal(files.files[0].clash, 'changed');
  assert.equal(text(), 'mine');
  // Put back as it was.
  serve({ versions: { body: { versions: { a: '1' } } } });
  await files.check(false);
  assert.equal(files.files[0].clash, undefined);
  serve({ versions: { body: { versions: { a: null } } } });
  await files.check(false);
  assert.equal(files.files[0].clash, 'gone');
  serve({ save: { body: { version: '3' } } });
  await files.save(file, true);
  assert.deepEqual([files.files[0].clash, file.version, file.dirty], [undefined, '3', false]);
});

test('a save that is refused keeps what was written', async () => {
  const { files, file } = opened(true);
  serve({ save: { status: 409, body: { error: 'x', code: 'error.fileChanged' } } });
  await files.save(file);
  assert.deepEqual([files.files[0].clash, file.dirty, file.version], ['changed', true, '1']);
  serve({ save: { status: 500, body: { error: 'disk full' } } });
  await files.save(file);
  assert.equal(files.files[0].error, 'disk full');
});

test('a chat that moves keeps only what is unsaved of the folder it left', () => {
  const { files } = opened(true);
  files.files.push({ path: 'b', dir: '/p', kind: 'text', version: '1', dirty: false });
  files.moveTo('/w');
  assert.deepEqual(files.files.map((f) => f.path), ['a']);
  assert.equal(files.dir, '/w');
});

test('a file is put back only as the version on screen, and its tab follows', async () => {
  const { files, file, text } = opened(true);
  files.activeKey = CodeFiles.key(file);
  const sent: unknown[] = [];
  const changes = (...list: object[]) => ({ changes: { body: { base: 'b', files: list } } });
  const change = { path: 'a', state: 'changed' as const, added: 1, removed: 1 };
  const answer = (answers: Parameters<typeof serve>[0]) => {
    serve(answers);
    const { fetch } = globalThis;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (url.includes('/discard')) sent.push(JSON.parse(String(init!.body)));
      return fetch(url, init);
    }) as never;
  };
  answer(changes(change));
  await files.loadChanges();
  files.discard(change);
  assert.equal(files.discarding, change);
  assert.equal(sent.length, 0);

  answer({ ...changes(change), discard: { status: 409, body: { error: 'moved on' } } });
  await files.putBack(change);
  assert.deepEqual(sent, [{ path: 'a', base: 'b', version: '1' }]);
  assert.deepEqual([files.files[0].dirty, files.files[0].error, text()], [true, 'moved on', 'mine']);

  // A new one is gone.
  answer({ ...changes(), discard: { body: {} } });
  await files.putBack({ ...change, state: 'new' });
  assert.deepEqual([files.files.length, files.changes!.files], [0, []]);
});

test('outside a repository there is only the view of the files', async () => {
  const { files } = opened(false);
  files.view = 'changes';
  serve({ changes: { body: { files: null } } });
  await files.loadChanges();
  assert.equal(files.view, 'files');
});
