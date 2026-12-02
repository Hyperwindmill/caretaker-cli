import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formToProjectFile, projectFileToForm, validateRepositoryUrl } from './project_form_utils.js';

test('validateRepositoryUrl accepts empty and https, rejects ssh and everything else', () => {
  assert.equal(validateRepositoryUrl(''), null);
  assert.equal(validateRepositoryUrl('   '), null);
  assert.equal(validateRepositoryUrl('https://github.com/org/repo.git'), null);
  assert.match(validateRepositoryUrl('git@github.com:org/repo.git')!, /SSH/);
  assert.match(validateRepositoryUrl('ssh://git@host/repo.git')!, /SSH/);
  assert.match(validateRepositoryUrl('http://host/repo.git')!, /https:\/\//);
  assert.match(validateRepositoryUrl('ftp://host/repo')!, /https:\/\//);
});

test('validateRepositoryUrl rejects credentials embedded in the URL', () => {
  // An https prefix alone does not keep the token out of argv / .git/config.
  assert.match(validateRepositoryUrl('https://user:ghp_secret@github.com/o/r.git')!, /credentials/i);
  assert.match(validateRepositoryUrl('https://someone@github.com/o/r.git')!, /credentials/i);
});

test('projectFileToForm: absent keys become empty / inherit', () => {
  assert.deepEqual(projectFileToForm({ bootstrapCommands: ['a', 'b'], reviewEnabled: false }), {
    bootstrapText: 'a\nb',
    teardownText: '',
    dockerImage: '',
    maxRunSecondsText: '',
    planningEnabled: null,
    reviewEnabled: false,
    sddEnabled: null,
  });
});

test('formToProjectFile round-trips and omits unset', () => {
  const s = { bootstrapCommands: ['a'], maxRunSeconds: 600, reviewEnabled: false };
  assert.deepEqual(formToProjectFile(projectFileToForm(s)), s);
  assert.deepEqual(formToProjectFile(projectFileToForm({})), {});
  assert.deepEqual(
    formToProjectFile({ ...projectFileToForm({}), bootstrapText: ' x \n\n y ', maxRunSecondsText: 'abc', dockerImage: '  ' }),
    { bootstrapCommands: ['x', 'y'] },
  );
});
