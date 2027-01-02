import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, afterEach } from 'node:test';
import i18n from './i18n/index.js';

import { draftText, prettyArgs, popoverPosition, toolFile, resultMetric, toolView } from './toolFormat.js';

afterEach(() => void i18n.changeLanguage('en'));
const sum = (name: string, args: unknown) => toolView(name, args).summary;

test('toolView: native tools', () => {
  assert.deepEqual(toolView('read_file', { path: 'src/App.tsx', offset: 10, limit: 20 }), { kind: 'read', label: 'Read', summary: 'App.tsx:10–29' });
  assert.equal(sum('move', { from: 'x/a.ts', to: 'x/b.ts' }), 'a.ts → b.ts');
  assert.equal(sum('grep', { pattern: 'foo', path: 'src' }), '"foo" · src');
  assert.equal(sum('bash', { command: 'pnpm build' }), 'pnpm build');
  assert.equal(sum('bash', { command: 'x'.repeat(100) }, ), `${'x'.repeat(80)}…`);
  assert.equal(sum('fetch', { url: 'https://github.com/x/y' }), 'github.com/x/y');
  assert.equal(toolView('mcp__memory__memory_read', { ids: ['a'] }).kind, 'memory');
  assert.equal(sum('mcp__email__email_send', { to: ['a@b.c', 'd@e.f'], subject: 'Hi' }), 'a@b.c, d@e.f · Hi');
  assert.deepEqual(toolView('mcp__task__task_complete', { task_id: '1-2' }), { kind: 'task', label: 'Complete task', summary: '1-2' });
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

test('toolView: real shapes leave no raw JSON', () => {
  assert.equal(sum('read_conversation', { search: 'foo' }), '"foo"');
  assert.equal(sum('read_conversation', { from: 0, offset: 10 }), '#0');
  assert.equal(sum('Skill', { skill: 'pdf' }), 'pdf');
  assert.equal(sum('BashOutput', { bash_id: 'b1' }), 'b1');
  assert.equal(sum('mcp__task__task_create', { project_id: 'p', title: 'Fix it' }), 'Fix it');
  assert.equal(toolView('mcp__caretaker__task_get_state', {}).kind, 'task');
  assert.equal(toolView('mcp__caretaker__email_send', {}).kind, 'email');
  assert.equal(toolView('mcp__caretaker__memory_read', {}).kind, 'memory');
  assert.equal(toolView('mcp__coordinator__task_list', {}).kind, 'task');
  assert.equal(toolView('mcp__caretaker-coordinator__task_start', {}).kind, 'task');
  assert.equal(sum('invoke_agent', { task: 'find the bug' }), 'find the bug');
  assert.equal(sum('mcp__wake__wake_schedule', { minutes: 5, note: 'check' }), 'check');
  assert.equal(sum('get_agent_context', {}), '');
  assert.equal(sum('TodoWrite', { todos: [{ content: 'a' }] }), '');
  assert.equal(sum('apply_patch', { input: '*** Begin Patch\n*** Update File: src/a.ts\n' }), 'a.ts');
  assert.equal(sum('Grep', { pattern: 'foo', path: 'src', glob: '*.ts' }), '"foo" · src');
  assert.equal(toolView('mcp__task__email_send', {}).kind, 'email');
  assert.equal(toolView('mcp__task__memory_read', {}).kind, 'memory');
  assert.equal(toolView('mcp__caretaker-wake__wake_schedule', {}).kind, 'wake');
  assert.equal(toolView('shell', {}).kind, 'shell');
  assert.equal(toolView('exec_command', {}).kind, 'shell');
  assert.equal(toolView('update_plan', {}).kind, 'todo');
});

test('toolView: which terminal is read, and what for', () => {
  assert.deepEqual(toolView('mcp__caretaker-terminal__terminal_read', { terminal: 2, search: 'error' }), { kind: 'terminal', label: 'Read terminal', summary: '#2 · "error"' });
  assert.equal(sum('mcp__terminal__terminal_read', { lines: 50 }), '');
});

test('toolView: a third party tool keeps its own name', () => {
  for (const name of ['mcp__0a1b-2c3d__task', 'mcp__0a1b-2c3d__delete', 'mcp__my_server__read'])
    assert.deepEqual(toolView(name, {}), { kind: null, label: name, summary: '' });
  assert.equal(sum('my_tool', { name: { a: 1 } }), '{"name":{"a":1}}');
});

test('toolView: a move says which folder changes', () => {
  assert.equal(sum('move', { from: 'src/a.ts', to: 'lib/a.ts' }), 'src/a.ts → lib/a.ts');
  assert.equal(sum('move', { from: '/r/web/src/a.ts', to: '/r/cli/src/b.ts' }), 'web/src/a.ts → cli/src/b.ts');
  assert.equal(sum('move', { from: 'a.ts', to: './lib/a.ts' }), 'a.ts → lib/a.ts');
  assert.equal(sum('move', { from: 'src/a.ts', to: 'src' }), 'src/a.ts → src');
});

// Read from the sources: a new tool must come with a label of its own.
test("toolView: every tool of caretaker's families says what it does", () => {
  const cli = new URL('../../cli/src/', import.meta.url);
  const files = ['harness/tools/builtin/task_tools.ts', 'harness/tools/builtin/email_tools.ts', 'cli/web/coordinator/tools.ts', 'cli/web/wakes.ts', 'terminal/tools.ts', 'cli/web/chat_worktree.ts'];
  for (const file of files) {
    const source = readFileSync(new URL(file, cli), 'utf8');
    const prefix = /_PREFIX = '(mcp__\w+?__)'/.exec(source)?.[1] ?? '';
    const names = [...source.matchAll(/name: ['`](?:\$\{\w+_PREFIX\})?(\w+)['`]/g)].map((m) => (m[1].startsWith('mcp__') ? m[1] : prefix + m[1]));
    const labels = names.map((name) => toolView(name, {})).map((v, i) => (v.kind ? v.label : `no label: ${names[i]}`));
    assert.ok(names.length > 1, file);
    assert.deepEqual(labels.filter((l, i) => l.startsWith('no label') || labels.indexOf(l) !== i), [], file);
  }
});

test('toolView: mail and sub-agents say which one', () => {
  assert.equal(sum('mcp__email__email_read', { account: 'work', uid: 12 }), 'work · #12');
  assert.equal(sum('mcp__email__email_fetch', { account: 'work', limit: 5 }), 'work');
  assert.equal(sum('mcp__email__email_send', { account: 'work', to: 'a@b.c' }), 'a@b.c');
  assert.equal(sum('Task', { description: 'find bug', prompt: 'long', subagent_type: 'general-purpose' }), 'general-purpose · find bug');
  assert.equal(sum('invoke_agent', { name: 'rev', task: 'review x' }), 'rev · review x');
});

test('toolView: an unknown tool hides none of its arguments', () => {
  assert.equal(sum('db', { name: 'prod', action: 'drop' }), '{"name":"prod","action":"drop"}');
  assert.equal(sum('calendar', { from: '2026/01/02', to: '2026/01/09' }), '{"from":"2026/01/02","to":"2026/01/09"}');
  assert.deepEqual(toolView('constructor', {}), { kind: null, label: 'constructor', summary: '' });
  assert.equal(toolView('mcp__memory__delete_entities', {}).kind, null);
  // An ACP agent may give a call a title and no name.
  assert.equal(sum('Terminal', { command: 'ls', description: 'list' }), 'ls');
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

test('toolFile: the file a call is about, and where in it', () => {
  assert.deepEqual(toolFile('read_file', { path: 'a.ts', offset: 7 }), { path: 'a.ts', line: 7, text: undefined });
  assert.deepEqual(toolFile('Edit', { file_path: '/p/a.ts', old_string: 'x', new_string: 'y' }), { path: '/p/a.ts', line: undefined, text: 'y' });
  assert.equal(toolFile('multiedit', { path: 'a', edits: [{ oldString: 'x', newString: 'z' }] })?.text, 'z');
  assert.equal(toolFile('grep', { path: 'src', pattern: 'x' }), null);
  assert.equal(toolFile('mcp__other__write', { path: 'a' }), null);
  assert.equal(toolFile('write', null), null);
});
