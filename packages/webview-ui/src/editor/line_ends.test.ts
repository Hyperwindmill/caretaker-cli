import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changed, indentUnitOf, lineEnds } from './line_ends.js';

test('the line ends of a file', () => {
  assert.deepEqual(lineEnds('a\nb'), { eol: '\n', mixed: false });
  assert.deepEqual(lineEnds('a\r\nb\r\n'), { eol: '\r\n', mixed: false });
  for (const text of ['a\r\nb\n', '\na\r\n', 'a\rb', 'a\r\n\n']) assert.equal(lineEnds(text).mixed, true, JSON.stringify(text));
});

test('the indentation of a file', () => {
  assert.equal(indentUnitOf('a {\n\tb {\n\t\tc\n'), '\t');
  assert.equal(indentUnitOf('a:\n    b:\n        c\n  d\n'), '    ');
  assert.equal(indentUnitOf('/**\n * a\n */\nx'), '  ');
});

test('only what differs is replaced', () => {
  const apply = (a: string, b: string) => {
    const { from, to, insert } = changed(a, b);
    assert.equal(a.slice(0, from) + insert + a.slice(to), b);
    return [from, to, insert];
  };
  assert.deepEqual(apply('one two three', 'one 2 three'), [4, 7, '2']);
  assert.deepEqual(apply('aa', 'aaa'), [2, 2, 'a']);
  assert.deepEqual(apply('aaa', 'a'), [1, 3, '']);
  assert.deepEqual(apply('x', 'x'), [1, 1, '']);
});
