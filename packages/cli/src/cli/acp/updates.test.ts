import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  promptToInput,
  terminalCards,
  toolCallFields,
  toolResultUpdate,
  toolTitle,
} from './updates.js';

test('toolTitle: the command, the file, or the tool name without the server id', () => {
  assert.equal(toolTitle('bash', { command: 'ls -la' }), 'ls -la');
  assert.equal(toolTitle('read_file', { path: 'src/a.ts' }), 'read_file src/a.ts');
  assert.equal(toolTitle('mcp__6f1c-22__get_issue', {}), 'get_issue');
  assert.equal(toolTitle('list_agents', undefined), 'list_agents');
});

test('toolCallFields: edits become diffs on absolute paths, for our tools and Claude Code ones', () => {
  const ours = toolCallFields(
    '1',
    'multiedit',
    { path: 'a.ts', edits: [{ oldString: 'a', newString: 'b' }] },
    '/p',
    true,
  );
  assert.deepEqual(ours.content, [{ type: 'diff', path: '/p/a.ts', oldText: 'a', newText: 'b' }]);
  assert.deepEqual(ours.locations, [{ path: '/p/a.ts' }]);
  const claude = toolCallFields(
    '2',
    'Edit',
    { file_path: '/p/a.ts', old_string: 'a', new_string: 'b' },
    '/p',
    true,
  );
  assert.deepEqual(claude.content, ours.content);
  assert.equal(claude.kind, 'edit');
  assert.deepEqual(
    toolCallFields('3', 'read_file', { path: 'a.ts' }, '/p', true).content,
    undefined,
  );
});

test('toolResultUpdate: a finished edit keeps its diff, a failed one shows why', () => {
  const diff = { type: 'diff' as const, path: '/p/a.ts', oldText: 'a', newText: 'b' };
  assert.equal('content' in toolResultUpdate('1', 'ok', [diff]), false);
  const failed = toolResultUpdate('1', 'Error: no match', [diff]);
  assert.equal('status' in failed && failed.status, 'failed');
  assert.equal('content' in failed, true);
  const printed = toolResultUpdate('1', 'a\n```\nb', undefined) as any;
  assert.equal(printed.content[0].content.text, '````\na\n```\nb\n````');
});

test('toolResultUpdate: what the supervisor approved says why, as plain text', () => {
  const diff = { type: 'diff' as const, path: '/p/a.ts', oldText: 'a', newText: 'b' };
  const why = [{ tool: 'write', reason: 'you asked\nfor [it](http://x)' }];
  const edited = toolResultUpdate('1', 'ok', [diff], why) as any;
  assert.deepEqual(edited.content[0], diff);
  assert.equal(
    edited.content[1].content.text,
    'The supervisor approved write: you asked for \\[it\\](http://x)',
  );
  assert.equal((toolResultUpdate('1', 'out', undefined, why) as any).content.length, 2);
});

test('promptToInput: mentions stay in place, embedded files follow the text', () => {
  assert.deepEqual(
    promptToInput([
      { type: 'text', text: 'Compare ' },
      { type: 'resource_link', name: 'a.ts', uri: 'file:///p/a.ts' },
      { type: 'text', text: ' with ' },
      { type: 'resource', resource: { uri: 'file:///p/b.ts', text: 'B' } },
      { type: 'image', data: 'AAAA', mimeType: 'image/svg+xml' },
    ]),
    {
      text: 'Compare [a.ts](file:///p/a.ts) with file:///p/b.ts\n\n<context uri="file:///p/b.ts">\nB\n</context>',
      attachments: [{ name: 'image.svg', mime: 'image/svg+xml', base64: 'AAAA' }],
    },
  );
});

test('terminalCards: a command gets a terminal with its output; other calls are left alone', () => {
  const card = terminalCards('/p');
  const start = card({
    sessionUpdate: 'tool_call',
    status: 'in_progress',
    ...toolCallFields('1', 'bash', { command: 'ls' }, '/p', true),
  });
  assert.deepEqual('content' in start && start.content, [{ type: 'terminal', terminalId: '1' }]);
  const end = card(toolResultUpdate('1', '[exit 2]\na.ts', undefined));
  assert.equal('content' in end, false);
  assert.deepEqual(end._meta?.terminal_output, { terminal_id: '1', data: 'a.ts' });
  assert.deepEqual(end._meta?.terminal_exit, { terminal_id: '1', exit_code: 2 });
  const why = [{ tool: 'bash', reason: 'you\x1b[31m asked' }];
  assert.deepEqual(card(toolResultUpdate('1', '[exit 0]\na.ts', undefined, why))._meta, {
    terminal_output: {
      terminal_id: '1',
      data: 'a.ts\n\x1b[2mThe supervisor approved bash: you [31m asked\x1b[0m\n',
    },
    terminal_exit: { terminal_id: '1', exit_code: 0 },
  });
  const back = card({ sessionUpdate: 'tool_call_update', toolCallId: '1', content: [] });
  assert.deepEqual('content' in back && back.content, [{ type: 'terminal', terminalId: '1' }]);
  const other = toolResultUpdate('2', 'x', undefined);
  assert.equal(card(other), other);
});
