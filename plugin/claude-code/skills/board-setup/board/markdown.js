// Markdown bodies (handoff notes, objectives, messages) as sanitized, self-contained blocks.
// marked and DOMPurify are classic scripts loaded by index.html before the modules.
import { el } from './state.js';

const MD_CSS = `
:host { display: block; overflow-wrap: anywhere; }
:host > :first-child { margin-top: 0; } :host > :last-child { margin-bottom: 0; }
p, ul, ol, pre, blockquote, table { margin: 0 0 0.7em; }
h1, h2, h3, h4, h5, h6 { font-size: 1em; font-weight: 600; margin: 1em 0 0.4em; }
ul, ol { padding-left: 1.4em; } li > input { margin: 0 0.4em 0 0; }
code { font: 0.9em var(--font-mono); background: var(--code-bg); border-radius: 4px; padding: 1.5px 4px; color: var(--cyan); }
pre { overflow-x: auto; background: var(--code-bg); border: 1px solid var(--line); border-radius: 10px; padding: 10px; }
pre code { background: none; padding: 0; color: inherit; }
blockquote { border-left: 3px solid var(--line); padding-left: 10px; color: var(--muted); }
a { color: var(--blue); }
table { border-collapse: collapse; display: block; overflow-x: auto; }
th, td { border: 1px solid var(--line); padding: 3px 8px; text-align: left; }
hr { border: 0; border-top: 1px solid var(--line); }`;
if (window.DOMPurify) {
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'INPUT') {
      // Task-list ticks only, and never editable.
      if (node.getAttribute('type') !== 'checkbox') node.remove();
      else node.setAttribute('disabled', '');
    }
    if (node.tagName === 'A') {
      if (!/^https:\/\//i.test(node.getAttribute('href') || '')) node.removeAttribute('href');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });
}
export function md(text) {
  const wrap = el('div', 'md');
  if (!window.marked || !window.DOMPurify) {
    wrap.append(el('p', 'prose', text));
    return wrap;
  }
  const clean = DOMPurify.sanitize(marked.parse(text, { gfm: true, breaks: true }), {
    FORBID_TAGS: ['style', 'form', 'button', 'select', 'textarea', 'img', 'svg', 'math'],
    FORBID_ATTR: ['style', 'color', 'bgcolor', 'class', 'id'],
    RETURN_DOM_FRAGMENT: true,
  });
  const host = el('div');
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = MD_CSS;
  root.append(style, clean);
  wrap.append(host);
  return wrap;
}
