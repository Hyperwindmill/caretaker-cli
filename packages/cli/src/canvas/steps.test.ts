import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { canvasSource, readSteps } from './steps.js';
import {
  answerPlan,
  changeCanvas,
  copyCanvas,
  onCanvasChange,
  readCanvas,
  sessionCanvases,
  type CanvasChange,
} from './store.js';
import { canvasTools } from './tools.js';

const previousHome = process.env.CARETAKER_HOME;
let home: string;
before(() => {
  home = mkdtempSync(path.join(tmpdir(), 'canvas-steps-'));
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
      .find((t) => t.name === `mcp__canvas__${tool}`)!
      .execute(args, {} as never)
  ).content as string;
const idIn = (answer: string): string => /c-[0-9a-f]{12}/.exec(answer)![0];
const plan = {
  name: 'Move',
  content: 'Why.',
  phases: [{ title: 'Read', details: 'All of it.' }, { title: 'Write' }],
};
const statuses = async (id: string) => (await readCanvas(id))!.steps!.map((s) => s.status);

test('a plan waits, is approved for the version that was read, and is carried out', async () => {
  const made = await use('p1', 'plan_create', plan);
  const id = idIn(made);
  assert.match(made, /waiting for approval.*Ids: 1 "Read", 2 "Write"\. Canvas c-\w+: "Move"\.$/);
  assert.match(
    await use('p1', 'canvas_read', { id }),
    /^Not approved yet[^]*Why\.\n\n1\. \[pending\] Read\n {3}All of it\.\n2\. \[pending\] Write$/,
  );

  await use('p1', 'plan_update', { id, content: 'Why not.' });
  assert.equal(await answerPlan(id, 1, 'given'), null, 'the user read another version');
  assert.equal((await answerPlan(id, 2, 'given'))!.approval, 'given');
  assert.equal(await answerPlan(id, 2, 'given'), null, 'once is enough');
  assert.match(await use('p1', 'canvas_read', { id }), /^Approved by the user\./);

  const answer = await use('p1', 'plan_set_phase', { id, phase: 1, status: 'done' });
  assert.match(
    answer,
    /^phase 1 is done; 1 of 2 over, next: 2 "Write" \(pending\)\. Canvas c-\w+: "Move"\.$/,
  );
  const after = (await readCanvas(id))!;
  assert.deepEqual([after.approval, after.revision], ['given', 2], 'progress is not a new version');
});

test('a change to an approved plan asks again, and brings it on screen', async () => {
  const id = idIn(await use('p2', 'plan_create', plan));
  await answerPlan(id, 1, 'given');
  await use('p2', 'plan_set_phase', { id, phase: '1', status: 'done' });
  await changeCanvas(id, () => ({ open: false }));
  const seen: CanvasChange[] = [];
  const stop = onCanvasChange((c) => seen.push(c));
  const phases = [{ id: '2', title: 'Write' }, { title: 'Check' }, { id: '1', ...plan.phases[0] }];
  assert.match(await use('p2', 'plan_update', { id, phases }), /waiting for approval/);
  stop();
  assert.deepEqual(seen, [{ sessionId: 'p2', show: id }]);
  const now = (await readCanvas(id))!;
  assert.deepEqual([now.approval, now.open], ['waiting', true]);
  assert.deepEqual(
    now.steps!.map((s) => `${s.id} ${s.title} ${s.status}`),
    ['2 Write pending', '3 Check pending', '1 Read done'],
  );

  await answerPlan(id, now.revision, 'given');
  await use('p2', 'plan_update', { id, phases: now.steps });
  assert.equal((await readCanvas(id))!.approval, 'given', 'the same words need no new answer');
});

test('a yes written in the chat: the button goes away when the work starts', async () => {
  const id = idIn(await use('p3', 'plan_create', plan));
  await use('p3', 'plan_set_phase', { id, phase: '1', status: 'in_progress' });
  assert.equal((await readCanvas(id))!.approval, undefined);
});

test('a checklist: items change, and keep their status by id', async () => {
  const id = idIn(await use('p4', 'checklist_create', { name: 'L', items: ['a', 'b'] }));
  await use('p4', 'checklist_set_item', { id, item: '1', status: 'done' });
  await use('p4', 'checklist_update', {
    id,
    items: [{ text: 'new' }, { id: '1', text: 'a, reworded' }],
  });
  assert.deepEqual(await statuses(id), ['pending', 'done']);
  assert.equal(await use('p4', 'canvas_read', { id }), '3. [pending] new\n1. [done] a, reworded');
  assert.match(await use('p4', 'canvas_read', {}), /"L" \(checklist, tab open\)/);
  const [summary] = await sessionCanvases('p4');
  assert.equal(summary!.steps!.length, 2);
});

test('statuses set at the same time are all kept', async () => {
  const id = idIn(await use('p5', 'checklist_create', { name: 'L', items: ['a', 'b', 'c'] }));
  await Promise.all(
    ['1', '2', '3'].map((item) => use('p5', 'checklist_set_item', { id, item, status: 'done' })),
  );
  assert.deepEqual(await statuses(id), ['done', 'done', 'done']);
});

test('what the agent got wrong is said, and changes nothing', async () => {
  const id = idIn(await use('p6', 'plan_create', plan));
  const list = idIn(await use('p6', 'checklist_create', { name: 'L', items: ['a'] }));
  for (const [tool, args, said] of [
    ['plan_create', { ...plan, name: ' ' }, /name is required/],
    ['plan_create', { ...plan, phases: [] }, /at least one phase/],
    ['plan_create', { ...plan, phases: [{ details: 'x' }] }, /phase 1 has no text/],
    ['plan_update', { id }, /give content, phases or both/],
    ['plan_update', { id, phases: [{ id: '9', title: 'x' }] }, /no phase with id "9"/],
    ['plan_update', { id: list, content: 'x' }, /is not a plan/],
    ['plan_set_phase', { id, phase: '9', status: 'done' }, /no phase "9"\. Ids: 1, 2/],
    ['plan_set_phase', { id, phase: '1', status: 'finished' }, /status must be one of/],
    ['canvas_update', { id, content: 'x' }, /change it with plan_update/],
    ['checklist_set_item', { id: 'c-000000000000', item: '1', status: 'done' }, /no canvas/],
  ] as const) {
    assert.match(await use('p6', tool, args), said);
  }
  assert.match(
    await use('other', 'plan_set_phase', { id, phase: '1', status: 'done' }),
    /no canvas/,
  );
  assert.equal((await readCanvas(id))!.revision, 1);
  assert.throws(
    () =>
      readSteps(
        [
          { id: '1', title: 'a' },
          { id: '1', title: 'b' },
        ],
        'item',
        readSteps(['a'], 'item'),
      ),
    /twice/,
  );
});

test('a copy keeps how far the plan is, and waits for no answer', async () => {
  const id = idIn(await use('p7', 'plan_create', plan));
  const copy = (await copyCanvas(id))!;
  assert.deepEqual([copy.kind, copy.steps!.length, copy.approval], ['plan', 2, undefined]);
  assert.equal(await answerPlan(copy.id, copy.revision, 'given'), null);
});

test('on paper and in the exports the phases are a task list', () => {
  assert.equal(
    canvasSource({
      content: 'Why.',
      kind: 'plan',
      steps: [
        { id: '1', title: 'Read', details: 'a\n\nb', status: 'done' },
        { id: '2', title: 'Write', status: 'skipped' },
      ],
    }),
    'Why.\n\n- [x] **Read**\n\n  a\n\n  b\n\n- [ ] **~~Write~~**',
  );
});

test('one plan at a time waits for an answer; a discarded one is over', async () => {
  const both = await Promise.all([use('p8', 'plan_create', plan), use('p8', 'plan_create', plan)]);
  assert.match(both[1]!, /"Move" \(c-\w+\) is still waiting.*plan_update.*plan_discard/);
  const id = idIn(both[0]!);
  assert.match(await use('p9', 'plan_create', plan), /^Shown/, 'another conversation is free');
  await use('p8', 'checklist_create', { name: 'L', items: ['a'] });

  assert.equal((await answerPlan(id, 1, 'discarded'))!.approval, 'discarded');
  assert.match(await use('p8', 'canvas_read', { id }), /^Discarded/);
  for (const [tool, args] of [
    ['plan_update', { content: 'x' }],
    ['plan_set_phase', { phase: '1', status: 'done' }],
  ] as const)
    assert.match(await use('p8', tool, { id, ...args }), /was discarded/);

  const second = idIn(await use('p8', 'plan_create', plan));
  assert.match(await use('p8', 'plan_discard', { id: second }), /^Discarded\. Canvas/);
  const third = idIn(await use('p8', 'plan_create', plan));
  await answerPlan(third, 1, 'given');
  assert.match(await use('p8', 'plan_create', plan), /^Shown/, 'an approved plan waits no more');
});
