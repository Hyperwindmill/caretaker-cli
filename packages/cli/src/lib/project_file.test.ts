import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ProjectConfig } from 'caretaker-types';
import {
  PROJECT_FILE_REL,
  normalizeRemote,
  parseProjectFile,
  projectFileFromConfig,
  readOriginRemote,
  readProjectFile,
  sameProjectFile,
  serializeProjectFile,
  writeProjectFile,
} from './project_file.js';

const exec = promisify(execFile);
const dirs: string[] = [];
const tempDir = async () => {
  const d = await mkdtemp(join(tmpdir(), 'ct-projfile-'));
  dirs.push(d);
  return d;
};
after(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

test('normalizeRemote turns ssh into https, strips credentials, leaves the rest', () => {
  assert.equal(normalizeRemote('git@github.com:org/repo.git'), 'https://github.com/org/repo.git');
  assert.equal(normalizeRemote('ssh://git@gitlab.com/org/repo.git'), 'https://gitlab.com/org/repo.git');
  assert.equal(normalizeRemote('ssh://git@host:2222/org/repo'), 'https://host/org/repo');
  assert.equal(normalizeRemote('https://user:tok@github.com/org/repo.git'), 'https://github.com/org/repo.git');
  assert.equal(normalizeRemote('https://github.com/org/repo.git'), 'https://github.com/org/repo.git');
  assert.equal(normalizeRemote('/srv/mirror.git'), '/srv/mirror.git');
});

test('normalizeRemote strips credentials whatever the scheme case or parseability', () => {
  assert.equal(normalizeRemote('http://user:ghp_tok@github.com/o/r.git'), 'http://github.com/o/r.git');
  assert.equal(normalizeRemote('HTTPS://user:tok@github.com/o/r.git'), 'https://github.com/o/r.git');
  assert.equal(normalizeRemote('https://user:tok@ho st/x'), 'https://ho st/x');
  assert.equal(normalizeRemote('https://host/path@v2/x'), 'https://host/path@v2/x');
});

test('parseProjectFile keeps known keys, ignores unknown, trims and drops blanks', () => {
  assert.deepEqual(
    parseProjectFile('{"bootstrapCommands":[" pnpm i ",""],"reviewEnabled":false,"future":1,"dockerImage":"  "}'),
    { bootstrapCommands: ['pnpm i'], reviewEnabled: false },
  );
});

test('parseProjectFile rejects bad types and bad JSON', () => {
  assert.throws(() => parseProjectFile('{'), /JSON/);
  assert.throws(() => parseProjectFile('[]'), /object/);
  assert.throws(() => parseProjectFile('{"bootstrapCommands":"pnpm i"}'), /bootstrapCommands/);
  assert.throws(() => parseProjectFile('{"teardownCommands":[1]}'), /teardownCommands/);
  assert.throws(() => parseProjectFile('{"dockerImage":3}'), /dockerImage/);
  assert.throws(() => parseProjectFile('{"maxRunSeconds":1.5}'), /maxRunSeconds/);
  assert.throws(() => parseProjectFile('{"maxRunSeconds":0}'), /maxRunSeconds/);
  assert.throws(() => parseProjectFile('{"sddEnabled":"yes"}'), /sddEnabled/);
});

test('serializeProjectFile: fixed order, omits unset, trailing newline', () => {
  const text = serializeProjectFile({ sddEnabled: false, bootstrapCommands: ['a'], maxRunSeconds: 600 });
  assert.equal(text, '{\n  "bootstrapCommands": [\n    "a"\n  ],\n  "maxRunSeconds": 600,\n  "sddEnabled": false\n}\n');
});

test('projectFileFromConfig drops personal fields, nulls and empties', () => {
  const p: ProjectConfig = {
    id: 'acme',
    name: 'Acme',
    description: '',
    workingDir: '/x',
    agentId: 'dev',
    active: true,
    repositoryUrl: 'https://h/r.git',
    repositoryToken: 'secret',
    bootstrapCommands: [],
    planningEnabled: null,
    reviewEnabled: false,
    dockerImage: 'node:22',
  };
  assert.deepEqual(projectFileFromConfig(p), { dockerImage: 'node:22', reviewEnabled: false });
});

test('sameProjectFile ignores key order and compares values', () => {
  assert.equal(sameProjectFile({ reviewEnabled: false, bootstrapCommands: ['a'] }, { bootstrapCommands: ['a'], reviewEnabled: false }), true);
  assert.equal(sameProjectFile({ reviewEnabled: false }, {}), false);
});

test('write then read round-trips and creates .caretaker/', async () => {
  const dir = await tempDir();
  const s = { bootstrapCommands: ['pnpm i'], maxRunSeconds: 600, reviewEnabled: false };
  await writeProjectFile(dir, s);
  assert.equal(await readFile(join(dir, PROJECT_FILE_REL), 'utf8'), serializeProjectFile(s));
  assert.deepEqual(await readProjectFile(dir), s);
});

test('writeProjectFile keeps keys it does not know from the existing file', async () => {
  const dir = await tempDir();
  await mkdir(join(dir, '.caretaker'));
  await writeFile(join(dir, PROJECT_FILE_REL), '{"future":{"x":1},"bootstrapCommands":["old"]}');
  await writeProjectFile(dir, { bootstrapCommands: ['new'] });
  const raw = JSON.parse(await readFile(join(dir, PROJECT_FILE_REL), 'utf8'));
  assert.deepEqual(raw, { bootstrapCommands: ['new'], future: { x: 1 } });
});

test('readProjectFile returns null when missing, throws when invalid', async () => {
  const dir = await tempDir();
  assert.equal(await readProjectFile(dir), null);
  assert.equal(await readProjectFile(join(dir, 'nope')), null);
  await mkdir(join(dir, '.caretaker'));
  await writeFile(join(dir, PROJECT_FILE_REL), '{');
  await assert.rejects(readProjectFile(dir), /JSON/);
});

test('readOriginRemote reads and normalises origin, null otherwise', async () => {
  const repo = await tempDir();
  await exec('git', ['init', '-q'], { cwd: repo });
  assert.equal(await readOriginRemote(repo), null);
  await exec('git', ['remote', 'add', 'origin', 'git@github.com:org/repo.git'], { cwd: repo });
  assert.equal(await readOriginRemote(repo), 'https://github.com/org/repo.git');
  const plain = await tempDir();
  assert.equal(await readOriginRemote(plain), null);
  assert.equal(await readOriginRemote(join(plain, 'missing')), null);
});
