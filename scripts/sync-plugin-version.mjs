// The caretaker-tasks plugin carries Caretaker's version: its manifest and the board's own
// copy (the board has no build step and is published as it sits). Run by `pnpm version-packages`
// after `changeset version`, which has already committed: with `--commit` this adds one commit
// of its own, so the release tag goes on that one.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const version = JSON.parse(readFileSync(`${root}packages/cli/package.json`, 'utf8')).version;
const manifest = `${root}plugin/claude-code/.claude-plugin/plugin.json`;
const board = `${root}plugin/claude-code/skills/board-setup/board/version.js`;
writeFileSync(manifest, readFileSync(manifest, 'utf8').replace(/"version": "[^"]*"/, `"version": "${version}"`));
writeFileSync(board, `// Written by scripts/sync-plugin-version.mjs at release: Caretaker's version, which is the plugin's too.\nexport const VERSION = '${version}';\n`);
if (process.argv.includes('--commit')) {
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'inherit' });
  git('add', manifest, board);
  try { execFileSync('git', ['diff', '--cached', '--quiet'], { cwd: root }); }
  catch { git('commit', '-m', `chore(plugin): caretaker-tasks ${version}`); }
}
console.log(`caretaker-tasks ${version}`);
