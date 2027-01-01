import test from 'node:test';
import assert from 'node:assert/strict';
import { heightAboveKeyboard } from './steady_page.js';

test('the page is as high as what the keyboard leaves', () => {
  assert.equal(heightAboveKeyboard(844, { height: 508.4, scale: 1 }), 508);
});

test('a browser bar is not a keyboard, nor is a page enlarged by the user', () => {
  assert.equal(heightAboveKeyboard(844, { height: 844, scale: 1 }), undefined);
  assert.equal(heightAboveKeyboard(844, { height: 790, scale: 1 }), undefined);
  assert.equal(heightAboveKeyboard(844, { height: 422, scale: 2 }), undefined);
});
