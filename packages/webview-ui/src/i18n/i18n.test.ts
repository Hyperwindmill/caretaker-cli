import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import i18n, { chosenLanguage, localeFor } from './index.js';
import en from './locales/en.json' with { type: 'json' };
import it from './locales/it.json' with { type: 'json' };

const SRC = new URL('../', import.meta.url);

// Screens whose texts are still in the code. Only ever remove from this list.
const NOT_YET = new Set([
  'AgentsTab.tsx',
  'ApiAccessTab.tsx',
  'BuiltinSttBlock.tsx',
  'BuiltinVoiceBlock.tsx',
  'DesktopTab.tsx',
  'FolderPicker.tsx',
  'McpTab.tsx',
  'MemoryTab.tsx',
  'OrchestrationTab.tsx',
  'PluginsTab.tsx',
  'ProjectRepoSync.tsx',
  'ProjectsTab.tsx',
  'ProjectsTabSettings.tsx',
  'PronunciationTable.tsx',
  'ProvidersTab.tsx',
  'SecretInput.tsx',
  'ServicesTab.tsx',
  'TaskCycleView.tsx',
  'ToolPolicyPicker.tsx',
  'VoiceBackendBlock.tsx',
  'VoiceTab.tsx',
]);

const flat = (o: object, prefix = ''): [string, string][] =>
  Object.entries(o).flatMap(([k, v]) => (typeof v === 'string' ? [[prefix + k, v] as [string, string]] : flat(v, `${prefix}${k}.`)));

/** What a translation must keep: `{{values}}` and `<tags>`. */
const slots = (text: string) => (text.match(/\{\{\w+\}\}|<\/?\w+>/g) ?? []).sort();

test('every language keeps the values and tags of the English text', () => {
  const texts = new Map(flat(it));
  for (const [key, text] of flat(en)) assert.deepEqual(slots(texts.get(key)!), slots(text), key);
});

test('a language caretaker does not have is not chosen', () => {
  assert.equal(chosenLanguage('it'), 'it');
  for (const tag of [undefined, '', 'xx', 'toString']) assert.equal(chosenLanguage(tag), null);
});

test("dates follow the browser's variant of the chosen language", () => {
  assert.equal(localeFor('en', ['it-IT', 'en-GB', 'en-US']), 'en-GB');
  assert.equal(localeFor('it', ['en-US']), 'it');
});

test('a text is found in the language asked for', () => {
  assert.equal(i18n.t('common.cancel'), 'Cancel');
  assert.equal(i18n.t('common.cancel', { lng: 'it' }), 'Annulla');
});

const TEXT_ATTRIBUTES = new Set(['title', 'placeholder', 'aria-label', 'alt', 'label']);
const NAMES = new Set(['Caretaker']);
const isText = (s: string) => /[A-Za-z]{2}/.test(s) && !NAMES.has(s.trim());

/** Texts written in the JSX: between tags, in an attribute people read, or as
 *  either side of a condition there. */
function textsInCode(name: string): string[] {
  const file = ts.createSourceFile(name, readFileSync(new URL(name, SRC), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const literal = (node: ts.Node): void => {
    if (ts.isConditionalExpression(node)) [node.whenTrue, node.whenFalse].forEach(literal);
    else if (ts.isBinaryExpression(node)) literal(node.right);
    else if (ts.isParenthesizedExpression(node)) literal(node.expression);
    else if (ts.isStringLiteralLike(node) && isText(node.text)) found.push(node.text);
    else if (ts.isTemplateExpression(node) && isText([node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(' '))) found.push(node.getText());
  };
  const visit = (node: ts.Node): void => {
    const inTag = (tag: string) => ts.isJsxElement(node.parent) && node.parent.openingElement.tagName.getText() === tag;
    if (ts.isJsxText(node) && isText(node.text) && !inTag('code')) found.push(node.text.trim());
    else if (ts.isJsxExpression(node) && node.expression) {
      const attribute = ts.isJsxAttribute(node.parent) ? node.parent.name.getText() : null;
      if (attribute ? TEXT_ATTRIBUTES.has(attribute) : !inTag('style')) literal(node.expression);
    } else if (ts.isJsxAttribute(node) && node.initializer && ts.isStringLiteral(node.initializer) && TEXT_ATTRIBUTES.has(node.name.getText())) literal(node.initializer);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

test('no text is written in the components: it goes in i18n/locales', () => {
  for (const name of readdirSync(SRC).filter((f) => f.endsWith('.tsx') && !NOT_YET.has(f))) {
    assert.deepEqual(textsInCode(name), [], name);
  }
});

test('the list of screens still to translate is up to date', () => {
  for (const name of NOT_YET) assert.notDeepEqual(textsInCode(name), [], `${name} is translated: take it off the list`);
});
