// The board ships @hyperwindmill/caretaker-protocol's modules as files of its own, since it has
// no build step. They must be the package's, byte for byte: scripts/sync-plugin-protocol.mjs
// (from the repository root) copies them again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const MODULES = ['envelope.js', 'openapi.js', 'phases.js'];
const pkg = new URL('../../../packages/protocol/src/', import.meta.url);
const board = new URL('../skills/board-setup/board/', import.meta.url);

test("the board's protocol modules are the package's", { skip: !existsSync(pkg) && 'outside the caretaker-cli repository' }, () => {
  for (const name of MODULES) {
    assert.equal(readFileSync(new URL(name, board), 'utf8'), readFileSync(new URL(name, pkg), 'utf8'), `board/${name} differs: run node scripts/sync-plugin-protocol.mjs`);
  }
});
