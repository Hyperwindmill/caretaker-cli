import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageInLanguage } from './page_language.js';

const PAGE = '<!DOCTYPE html>\n<html lang="en" data-surface="web">';

test('the chosen language goes on <html>', () => {
  assert.equal(pageInLanguage(PAGE, 'it'), '<!DOCTYPE html>\n<html data-language="it" lang="en" data-surface="web">');
});

test('no language, or something that is not a language code, leaves the page alone', () => {
  for (const language of [undefined, null, '', 7, 'it"><script>', 'IT']) assert.equal(pageInLanguage(PAGE, language), PAGE);
});
