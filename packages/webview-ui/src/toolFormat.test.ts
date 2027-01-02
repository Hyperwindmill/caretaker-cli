import assert from 'node:assert/strict';
import { test, afterEach } from 'node:test';
import i18n from './i18n/index.js';

import { draftText, prettyArgs, popoverPosition, resultMetric, toolView } from './toolFormat.js';

afterEach(() => void i18n.changeLanguage('en'));
const sum = (name: string, args: unknown) => toolView(name, args).summary;

test('toolView: native tools', () => {
  assert.deepEqual(toolView('read_file', { path: 'src/App.tsx', offset: 10, limit: 20 }), { kind: 'read', label: 'Read', summary: 'App.tsx:10–29' });
  assert.equal(sum('move', { from: 'x/a.ts', to: 'y/b.ts' }), 'a.ts → b.ts');
  assert.equal(sum('grep', { pattern: 'foo', path: 'src' }), '"foo" · src');
  assert.equal(sum('bash', { command: 'pnpm build' }), 'pnpm build');
  assert.equal(sum('bash', { command: 'x'.repeat(100) }, ), `${'x'.repeat(80)}…`);
  assert.equal(sum('fetch', { url: 'https://github.com/x/y' }), 'github.com/x/y');
  assert.equal(toolView('mcp__memory__memory_read', { ids: ['a'] }).kind, 'memory');
  assert.equal(sum('mcp__email__email_send', { to: 'a@b.c', subject: 'Hi' }), 'a@b.c · Hi');
  assert.deepEqual(toolView('mcp__task__task_complete', { task_id: '1-2' }), { kind: 'task', label: 'Task', summary: '1-2' });
  assert.equal(toolView('mcp__task__task_submit_plan', {}).kind, 'plan');
});

test('toolView: Antigravity shapes', () => {
  assert.equal(sum('read_file', { Path: '/x/CHANGELOG.md', StartLine: 1, EndLine: 80 }), 'CHANGELOG.md:1–80');
  assert.equal(sum('run_command', { CommandLine: 'pnpm test', toolSummary: 'runs tests' }), 'pnpm test');
  assert.equal(sum('mystery', { toolSummary: 'does a thing' }), 'does a thing');
});

test('toolView: Claude Code and Codex shapes', () => {
  assert.equal(sum('Read', { file_path: '/a/b.ts', offset: 5, limit: 3 }), 'b.ts:5–7');
  assert.equal(toolView('Bash', { command: 'ls', description: 'list' }).summary, 'ls');
  assert.equal(sum('Grep', { pattern: 'x', path: 'src' }), '"x" · src');
  assert.equal(toolView('WebFetch', { url: 'https://a.io/p' }).kind, 'fetch');
  assert.equal(sum('shell', { command: ['bash', '-lc', 'ls -la'] }), 'ls -la');
});

test('toolView: unknown tool keeps its name and JSON', () => {
  assert.deepEqual(toolView('my_tool', { foo: 1 }), { kind: null, label: 'my_tool', summary: '{"foo":1}' });
});

test('toolView: label follows the language', async () => {
  await i18n.changeLanguage('it');
  assert.equal(toolView('read_file', {}).label, 'Lettura');
  assert.equal(resultMetric('a\nb'), '2 righe');
});

test('resultMetric: multiline → line count (ignores trailing newlines)', () => {
  assert.equal(resultMetric('a\nb\nc'), '3 lines');
  assert.equal(resultMetric('a\nb\n'), '2 lines');
});

test('resultMetric: single line → byte size', () => {
  assert.equal(resultMetric('hello'), '5 B');
  assert.equal(resultMetric('x'.repeat(2048)), '2.0 KB');
});

test('prettyArgs: empty for null / {}', () => {
  assert.equal(prettyArgs(null), '');
  assert.equal(prettyArgs({}), '');
  assert.equal(prettyArgs({ a: 1 }), '{\n  "a": 1\n}');
});

// --- popoverPosition (compact tool-bubble popover placement) ---

test('popoverPosition opens below the chip when it is in the upper viewport', () => {
  const p = popoverPosition({ top: 100, left: 40, bottom: 120 }, 1000, 800);
  assert.equal(p.top, 126); // bottom + gap(6)
  assert.equal(p.bottom, undefined);
  assert.equal(p.left, 40);
});

test('popoverPosition flips above when the chip is in the lower ~40% of the viewport', () => {
  const p = popoverPosition({ top: 600, left: 40, bottom: 620 }, 1000, 800);
  // 600 > 800 * 0.6 → open upward, anchored by `bottom`
  assert.equal(p.top, undefined);
  assert.equal(p.bottom, 800 - 600 + 6); // vh - rect.top + gap
});

test('popoverPosition clamps left into the viewport', () => {
  const wide = popoverPosition({ top: 100, left: 950, bottom: 120 }, 1000, 800, 6, 480);
  // maxWidth = min(480, 1000-16) = 480; left clamped to 1000 - 8 - 480 = 512
  assert.equal(wide.maxWidth, 480);
  assert.equal(wide.left, 512);

  const off = popoverPosition({ top: 100, left: -50, bottom: 120 }, 1000, 800);
  assert.equal(off.left, 8); // never less than 8
});

test('popoverPosition shrinks maxWidth on a narrow viewport', () => {
  const p = popoverPosition({ top: 100, left: 10, bottom: 120 }, 300, 800, 6, 480);
  assert.equal(p.maxWidth, 300 - 16); // min(480, vw-16) = 284
  // vw=300, maxWidth=284 → upper clamp = 300 - 8 - 284 = 8; left = max(8, min(10, 8)) = 8
  assert.equal(p.left, 8);
});

test('draftText: reads arguments cut anywhere', () => {
  assert.equal(draftText('{"command":"echo \\"hi\\"\\nls'), 'echo "hi"\nls');
  assert.equal(draftText('caff\\u00e8 a\\\\b \\u00'), 'caffè a\\b ');
  assert.equal(draftText('end\\'), 'end');
  assert.equal(draftText('{"comm'), '{"comm');
});
