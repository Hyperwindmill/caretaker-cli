import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileFinder, linkFiles } from './file_links.js';
import { renderMarkdown } from './markdown.js';

const find = fileFinder(['README.md', 'src/a.ts', 'src/app/[id]/page.tsx', 'lib/index.ts', 'src/index.ts', 'src/a b.ts', 'Makefile'], '/p');

test('a path as agents write it, with or without the line', () => {
  for (const written of ['src/a.ts', './src/a.ts', '/p/src/a.ts', 'a.ts']) assert.deepEqual(find(written), { path: 'src/a.ts' }, written);
  for (const written of ['src/a.ts:12', 'a.ts:12:5', 'src/a.ts:12-30', 'src/a.ts#L12', 'src/a.ts#L12-L30', 'src/a.ts(12,5)']) {
    assert.deepEqual(find(written), { path: 'src/a.ts', line: 12 }, written);
  }
  // Two files have this name, this one is not there, these are outside.
  for (const written of ['index.ts', 'src/none.ts', '/q/src/a.ts', '../a.ts', '/a.ts', './a.ts', 'src', '', ':12']) assert.equal(find(written), null, written);
});

const links = (markdown: string) =>
  [...linkFiles(renderMarkdown(markdown), find).matchAll(/data-file="([^"]*)"(?: data-line="(\d+)")?[^>]*>(.*?)<\/a>/g)].map((m) => [m[1], m[2], m[3]]);

test('paths become links in text, in inline code and in links', () => {
  assert.deepEqual(links('See `src/a.ts:3`, (src/a.ts:4) and README.md.'), [
    ['src/a.ts', '3', 'src/a.ts:3'],
    ['src/a.ts', '4', 'src/a.ts:4'],
    ['README.md', undefined, 'README.md'],
  ]);
  assert.deepEqual(links('[the page](src/app/[id]/page.tsx#L9) `src/a b.ts` `Makefile`'), [
    ['src/app/[id]/page.tsx', '9', 'the page'],
    ['src/a b.ts', undefined, 'src/a b.ts'],
    ['Makefile', undefined, 'Makefile'],
  ]);
});

test('everything else is as it was', () => {
  for (const text of ['```\nsrc/a.ts\n```', 'https://x.org/src/a.ts', '[x](https://x.org/README.md)', 'Node.js e/o 1.5 …', 'a < b && c.d', 'Makefile']) {
    assert.equal(linkFiles(renderMarkdown(text), find), renderMarkdown(text), text);
  }
});
