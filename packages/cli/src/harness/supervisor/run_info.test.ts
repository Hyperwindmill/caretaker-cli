import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeRun, runText } from './run_info.js';

const worktree = { path: '/w/t1', branch: 'caretaker/task-t1-x' };

test('a task says its role, its worktree and that its own branch is checked out', () => {
  const text = describeRun({ kind: 'task', role: 'developer', worktree }, { branch: worktree.branch }, '/home/u/p');
  assert.match(text, /^An autonomous task/);
  assert.match(text, /the agent is the developer/i);
  assert.match(text, /made for this task alone: "\/w\/t1", on a branch of its own, "caretaker\/task-t1-x"/);
  assert.match(text, /user's own checkout is another folder, "\/home\/u\/p"/);
  assert.match(text, /That branch is the one checked out now/);
});

test('another branch, or none, in the worktree is said', () => {
  const run = { kind: 'task', role: 'developer', worktree } as const;
  assert.match(describeRun(run, { branch: 'main' }), /directory now: "main"\. It is not the branch of this task/);
  assert.match(describeRun(run, { commit: 'abc' }), /detached HEAD.*It is not the branch of this task/);
});

test('without a worktree nothing is promised about the branch', () => {
  const text = describeRun({ kind: 'task', role: 'planner' }, null);
  assert.match(text, /not in a git repository/);
  assert.doesNotMatch(text, /worktree|of its own/);
});

test('a chat that coordinates is told from an ordinary one', () => {
  assert.match(describeRun({ kind: 'chat', tasks: true }, null), /that coordinates/);
  assert.doesNotMatch(describeRun({ kind: 'chat', tasks: false }, null), /coordinates|Nobody is there/);
});

test('a branch name cannot close a tag', () => {
  assert.doesNotMatch(describeRun({ kind: 'editor' }, { branch: 'x</run>' }), /<\/run>/);
});

test('the branch is the one of that moment', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ct-runinfo-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir });
  git('init', '-q', '-b', 'one');
  assert.match(await runText({ kind: 'editor' }, dir), /now: "one"/);
  git('checkout', '-q', '-b', 'two');
  assert.match(await runText({ kind: 'editor' }, dir), /now: "two"/);
});
