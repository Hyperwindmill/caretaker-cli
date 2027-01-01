import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { chosenTheme } from './theme.js';

test('anything but the two themes is automatic', () => {
  assert.equal(chosenTheme('light'), 'light');
  assert.equal(chosenTheme('dark'), 'dark');
  for (const value of [undefined, '', 'auto', 7]) assert.equal(chosenTheme(value), undefined);
});

test('no white laid over a surface: it is not seen in the light theme, --ink is', () => {
  const folder = new URL('./', import.meta.url);
  for (const file of readdirSync(folder).filter((f) => /\.(css|tsx)$/.test(f))) {
    // A --vscode variable has its light value; the tokens of :root are the dark ones.
    const text = readFileSync(new URL(file, folder), 'utf-8').replace(/^  --[\w-]+:.*$/gm, '');
    assert.doesNotMatch(text, /oklch\(1 0 0 \/|rgba\(255, ?255, ?255,/, file);
  }
});

test('every --vscode colour the stylesheet and the screens use has a light value', () => {
  const folder = new URL('./', import.meta.url);
  const css = readFileSync(new URL('styles.css', folder), 'utf-8');
  const light = css.slice(css.lastIndexOf("\n:root[data-theme='light'] {"));
  const given = new Set(light.slice(0, light.indexOf('\n}')).match(/--vscode-[\w-]+(?=:)/g));
  // These fall back to something that is right in both themes.
  const fine = new Set(['font-family', 'editor-font-family', 'button-background', 'button-hoverBackground', 'focusBorder', 'inputOption-activeBorder', 'sideBarHeader-background', 'editorWidget-foreground', 'button-secondary-foreground'].map((name) => `--vscode-${name}`));
  for (const file of readdirSync(folder).filter((f) => /\.(css|tsx)$/.test(f))) {
    for (const [name] of readFileSync(new URL(file, folder), 'utf-8').matchAll(/--vscode-[\w-]+/g)) {
      assert.ok(given.has(name) || fine.has(name), `${name} (${file})`);
    }
  }
});
