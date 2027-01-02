import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyCode, quoted, withCtrl } from './terminal_keys.js';

test('the keys a phone does not have', () => {
  assert.equal(keyCode('up', false), '\x1b[A');
  assert.equal(keyCode('left', true), '\x1bOD');
  assert.equal(keyCode('tab', true), '\t');
  assert.equal(withCtrl('c'), '\x03');
  assert.equal(withCtrl('C'), '\x03');
  assert.equal(withCtrl('['), '\x1b');
  assert.equal(withCtrl('1'), '1');
  assert.equal(withCtrl('\x1b[A'), '\x1b[A');
});

test('a selection in the message box', () => {
  assert.equal(quoted('\nerror: no   \n  at x  \n\n'), '```\nerror: no\n  at x\n```\n');
  assert.equal(quoted('a ```` b'), '`````\na ```` b\n`````\n');
});
