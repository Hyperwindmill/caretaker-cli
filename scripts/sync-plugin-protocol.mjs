// The caretaker-tasks board has no build step and is published as its files sit, so it cannot
// import @hyperwindmill/caretaker-protocol from npm: it ships the package's modules, copied byte
// for byte next to its own. Run after changing packages/protocol/src; plugin/claude-code's
// protocol.test.mjs fails while a copy differs.
import { copyFileSync } from 'node:fs';

export const PROTOCOL_MODULES = ['envelope.js', 'openapi.js', 'phases.js'];

const root = new URL('..', import.meta.url).pathname;
for (const name of PROTOCOL_MODULES) {
  copyFileSync(`${root}packages/protocol/src/${name}`, `${root}plugin/claude-code/skills/board-setup/board/${name}`);
  console.log(`board/${name}`);
}
