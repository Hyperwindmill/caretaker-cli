import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commandLineOf, looksOnly } from './looking_command.js';

const looks = (line: string) => looksOnly(line, 'linux');

test('commands that only read are recognised', () => {
  for (const line of [
    'ls -t /home/me/Agent/memory | head -n 5',
    'cd src && ls -la; pwd',
    'cat "my notes.md" \'other file.md\'',
    'grep -rn "foo\\|bar$" src 2>/dev/null | wc -l',
    'find . \\( -name "*.ts" -o -name \'*.js\' \\) -type f | sort -u | head',
    'find ~/notes -name a\\*',
    "sed -n '10,40p' a.ts",
    'rg -n todo ./src/*.ts 2>&1 | tail -3',
    'ls *.md || true',
  ]) assert.equal(looks(line), true, line);
});

test('whatever may write, run something else or hide it is not', () => {
  for (const line of [
    '',
    'ls;',
    'rm -rf x',
    'ls && rm x',
    'ls | xargs rm',
    'ls > out',
    'ls >> out',
    'ls 2>err',
    'ls 2>/dev/nullx',
    'cat <(rm x)',
    'ls $(rm x)',
    'ls `rm x`',
    'ls "$(rm x)"',
    'ls "`rm x`"',
    'ls & rm x',
    'ls\nrm x',
    '(rm x)',
    '{ rm x; }',
    '$CMD x',
    'A=1 ls',
    '/tmp/ls',
    'l* x',
    "cat 'a",
    'cat "a',
    "cat 'a\\' rm 'b'",
    'find . -delete',
    "find . '-delete'",
    'find . "-del"ete',
    'find . \\-delete',
    'find . -exec rm {} +',
    "find . -exec rm '{}' \\;",
    'find . -okdir rm x',
    'find . -fprintf out x',
    'find *',
    'find . -d*',
    'sort -o out in',
    'sort -uo out in',
    'sort --output=out in',
    'sort --compress-program=x in',
    'sort *',
    'rg --pre ./x y',
    'rg --hostname-bin=./x y',
    "sed -i 's/a/b/' f",
    "sed -n '1e rm x' f",
    "sed -n '1,5w out' f",
    "sed -n '1p' f -i",
    "sed -n '1p' *",
    'git log',
    'constructor x',
  ]) assert.equal(looks(line), false, line);
  assert.equal(looksOnly('ls', 'win32'), false);
});

test('the command is read only where it is surely the one that runs', () => {
  assert.equal(commandLineOf({ CommandLine: 'ls', WaitMsBeforeAsync: 5 }), 'ls');
  assert.equal(commandLineOf({ command: 'ls' }), 'ls');
  assert.equal(commandLineOf({ command: ['ls'] }), undefined);
  assert.equal(commandLineOf({ command: 'rm x', CommandLine: 'ls' }), undefined);
  assert.equal(commandLineOf('ls'), undefined);
  assert.equal(commandLineOf(undefined), undefined);
});
