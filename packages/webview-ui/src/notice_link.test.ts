import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clickedNotice, keepNotice, noticeInAddress } from './notice_link.js';

test('the address says what to open', () => {
  assert.equal(noticeInAddress(''), null);
  assert.equal(noticeInAddress('?setup'), null);
  assert.deepEqual(noticeInAddress('?open=abc'), { id: 'abc', projectId: undefined });
  assert.deepEqual(noticeInAddress('?open=task%3Ashop-3&project=shop'), { id: 'task:shop-3', projectId: 'shop' });
});

test('a click holds for a page that starts again right after, not later', () => {
  assert.equal(clickedNotice(), null);
  keepNotice({ id: 'abc' }, 1000);
  assert.deepEqual(clickedNotice(9000), { id: 'abc' });
  assert.equal(clickedNotice(12_000), null);
});
