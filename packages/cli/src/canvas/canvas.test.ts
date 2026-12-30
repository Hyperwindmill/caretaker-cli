import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createSession, deleteSession } from '../session/store.js';
import {
  changeCanvas,
  copyCanvas,
  deleteCanvas,
  onCanvasChange,
  readCanvas,
  savedCanvases,
  sessionCanvases,
  type CanvasChange,
} from './store.js';
import { canvasTools } from './tools.js';

const previousHome = process.env.CARETAKER_HOME;
let home: string;
before(() => {
  home = mkdtempSync(path.join(tmpdir(), 'canvas-'));
  process.env.CARETAKER_HOME = home;
});
after(() => {
  if (previousHome === undefined) delete process.env.CARETAKER_HOME;
  else process.env.CARETAKER_HOME = previousHome;
  rmSync(home, { recursive: true, force: true });
});

const use = async (session: string, tool: string, args: unknown): Promise<string> =>
  (
    await canvasTools(session)
      .find((t) => t.name === `mcp__canvas__canvas_${tool}`)!
      .execute(args, {} as never)
  ).content as string;
const idIn = (answer: string): string => /c-[0-9a-f]{12}/.exec(answer)![0];
const plan = { name: ' The\nplan ', format: 'markdown', content: '- [ ] one\n- [ ] two' };

test('an agent makes, reads, changes, closes and reopens a canvas', async () => {
  const seen: CanvasChange[] = [];
  const stop = onCanvasChange((c) => seen.push(c));
  const made = await use('s1', 'create', plan);
  const id = idIn(made);
  assert.equal(made, `Created and shown. Canvas ${id}: "The plan".`);
  assert.equal(await use('s1', 'read', { id }), plan.content);

  await use('s1', 'update', { id, old_text: '- [ ] one', new_text: '- [x] one $& $1' });
  const changed = (await readCanvas(id))!;
  assert.equal(changed.content, '- [x] one $& $1\n- [ ] two');
  assert.equal(changed.revision, 2);
  assert.equal(changed.name, 'The plan');

  await use('s1', 'close', { id });
  assert.match(await use('s1', 'read', {}), /"The plan" \(markdown, tab closed\)/);
  await use('s1', 'open', { id });
  assert.equal((await readCanvas(id))!.revision, 2, 'a tab is not a new revision');
  await use('s1', 'rename', { id, name: 'New' });
  assert.equal((await readCanvas(id))!.name, 'New');
  stop();
  assert.deepEqual(
    seen.map((c) => c.show !== undefined),
    [true, false, false, true, false],
  );
});

test('what the agent got wrong is said, and changes nothing', async () => {
  const id = idIn(await use('s2', 'create', { ...plan, content: 'aa' }));
  assert.match(await use('s2', 'create', {}), /name is required/);
  assert.match(
    await use('s2', 'create', { ...plan, content: '' }),
    /not valid JSON or were cut off/,
  );
  assert.match(await use('s2', 'create', { ...plan, format: 'pdf' }), /format must be/);
  assert.match(await use('s2', 'update', { id }), /either old_text/);
  assert.match(await use('s2', 'update', { id, old_text: 'a', content: 'b' }), /either old_text/);
  assert.match(await use('s2', 'update', { id, old_text: 'a', new_text: 'b' }), /occurs 2 times/);
  assert.match(await use('s2', 'update', { id, old_text: 'z', new_text: 'b' }), /was not found/);
  assert.match(await use('s2', 'update', { id, old_text: 'aa' }), /new_text is required/);
  assert.equal((await readCanvas(id))!.content, 'aa');
  assert.match(await use('s2', 'read', undefined), /tab open/);
});

test('a conversation reaches only its own canvases', async () => {
  const id = idIn(await use('s3', 'create', plan));
  for (const [tool, args] of [
    ['read', {}],
    ['update', { content: 'x' }],
    ['open', {}],
    ['close', {}],
    ['rename', { name: 'x' }],
  ] as const) {
    assert.match(await use('other', tool, { id, ...args }), /no canvas/);
  }
  assert.equal(await use('other', 'read', {}), 'This conversation has no canvas.');
  assert.equal(await readCanvas('../agents'), null);
});

test('a saved canvas is read from any conversation, and changed only from its own', async () => {
  const id = idIn(await use('s5', 'create', { ...plan, name: 'House style' }));
  await changeCanvas(id, () => ({ saved: true }));
  const copy = (await copyCanvas(id, 'Copy'))!;
  const list = await use('other', 'read', {});
  assert.match(list, /^This conversation has no canvas\.\n\nSaved by the user, read-only here:\n/);
  assert.ok(list.includes(`${id}: "House style" (markdown)`) && list.includes(copy.id));
  assert.equal(await use('other', 'read', { id }), plan.content);
  assert.equal(await use('other', 'read', { id: copy.id }), plan.content);
  assert.equal(
    (await use('s5', 'read', {})).split(id).length,
    2,
    'listed once in its own conversation',
  );
  for (const [tool, args] of [
    ['update', { content: 'x' }],
    ['open', {}],
    ['close', {}],
    ['rename', { name: 'x' }],
  ] as const) {
    assert.match(await use('other', tool, { id, ...args }), /can only be read here/);
  }
  assert.equal((await readCanvas(id))!.revision, 1);
  await deleteCanvas(id);
  await deleteCanvas(copy.id);
});

test('changes made at the same time are all kept', async () => {
  const id = idIn(await use('s4', 'create', { ...plan, content: 'a b c' }));
  await Promise.all(
    ['a', 'b', 'c'].map((l) => use('s4', 'update', { id, old_text: l, new_text: l.toUpperCase() })),
  );
  assert.equal((await readCanvas(id))!.content, 'A B C');
});

test('a saved canvas stays the same one; a copy is frozen; deleting the conversation spares both', async () => {
  const meta = await createSession({ agentId: 'a1', title: 'T' });
  const saved = idIn(await use(meta.id, 'create', plan));
  const plain = idIn(await use(meta.id, 'create', plan));
  await changeCanvas(saved, () => ({ saved: true }));
  const copy = (await copyCanvas(saved, 'Copy'))!;
  await use(meta.id, 'update', { id: saved, content: 'later' });
  assert.deepEqual(
    // Sorted: the two may have changed in the same millisecond.
    (await savedCanvases()).map((c) => c.id).sort(),
    [saved, copy.id].sort(),
  );
  assert.equal((await readCanvas(copy.id))!.content, plan.content);
  assert.ok(!('content' in (await savedCanvases())[0]!));

  await deleteSession('a1', meta.id);
  assert.equal(await readCanvas(plain), null);
  assert.equal((await readCanvas(saved))!.sessionId, null);
  assert.equal((await readCanvas(saved))!.content, 'later');
  assert.ok(await readCanvas(copy.id));
  assert.deepEqual(await sessionCanvases(meta.id), []);
  assert.ok(
    readdirSync(path.join(home, 'canvases')).every((f) => f.endsWith('.json')),
    'no temporary file is left',
  );
});
