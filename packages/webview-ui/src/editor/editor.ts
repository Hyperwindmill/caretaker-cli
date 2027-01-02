// The editor of the chat's panel, CodeMirror. A bundle of its own, loaded when
// the first file is opened (code_files.ts): import only its types elsewhere.

import { indentWithTab } from '@codemirror/commands';
import { HighlightStyle, LanguageDescription, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { unifiedMergeView } from '@codemirror/merge';
import { openSearchPanel } from '@codemirror/search';
import { Compartment, EditorState, Prec, type Text } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { basicSetup } from 'codemirror';
import { changed, indentUnitOf, lineEnds } from './line_ends.js';

export interface Selected {
  text: string;
  from: number;
  to: number;
}

export interface Place {
  line?: number;
  /** Its first line is looked for when the line is not known. */
  text?: string;
}

/** What the tab hears while it shows the file. */
export interface Listener {
  onSave: () => void;
  onSelect: (some: boolean) => void;
}

/** A file being edited. It lives as long as the file is open, in the page or not. */
export interface Buffer {
  text: () => string;
  /** Different from what was last marked as saved. */
  dirty: () => boolean;
  /** Returns what to write, and the function that marks exactly that as saved. */
  toSave: () => { content: string; done: () => void };
  /** The file's new content, of which nothing is unsaved. False when it has other
   *  line ends, and another buffer is needed. */
  reload: (content: string) => boolean;
  show: (parent: HTMLElement, on: Listener) => () => void;
  goTo: (place: Place) => void;
  selected: () => Selected | null;
  /** The line of the cursor, or those selected. */
  lines: () => { from: number; to: number };
  search: () => void;
  /** Shows what is different from `original`, each piece with a button that puts it
   *  back when `discard` names it. Null: the file alone. */
  compare: (original: string | null, discard?: string) => void;
  focus: () => void;
  close: () => void;
}

export interface Options {
  name: string;
  /** The screen is a phone's: long lines go on below. */
  wrap: boolean;
  /** CodeMirror's own words, in the language of the page. */
  phrases: Record<string, string>;
  label: string;
  readOnly?: boolean;
  onChange: () => void;
  /** The cursor or the selection is on other lines. */
  onMove?: () => void;
}

const highlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword], color: 'var(--code-keyword)' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp, tags.attributeValue], color: 'var(--code-string)' },
  { tag: [tags.comment, tags.meta], color: 'var(--code-comment)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.escape], color: 'var(--code-number)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.macroName], color: 'var(--code-function)' },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.tagName], color: 'var(--code-type)' },
  { tag: [tags.propertyName, tags.attributeName, tags.labelName], color: 'var(--code-property)' },
  { tag: tags.heading, color: 'var(--code-keyword)', fontWeight: 'bold' },
  { tag: tags.strong, fontWeight: 'bold' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--code-function)', textDecoration: 'underline' },
  { tag: tags.invalid, color: 'var(--danger-text, #f87171)' },
]);

// The rest of its look is in styles.css, under .code-tab.
const look = EditorView.theme({
  '&': { height: '100%', color: 'var(--vscode-foreground)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.55' },
  '.cm-content': { caretColor: 'var(--vscode-foreground)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--vscode-foreground)' },
  // Not see-through: long lines scroll under them.
  '.cm-gutters': { background: 'var(--vscode-editor-background, #161618)', border: '0', color: 'var(--vscode-descriptionForeground, oklch(var(--ink) / 0.6))' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'oklch(var(--ink) / 0.045)' },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--code-selection) !important',
  },
  '.cm-selectionMatch, .cm-searchMatch': { backgroundColor: 'var(--code-match)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--code-match-on)' },
  '&.cm-focused .cm-matchingBracket, .cm-matchingBracket': { backgroundColor: 'oklch(var(--ink) / 0.14)' },
  '.cm-foldPlaceholder': { background: 'oklch(var(--ink) / 0.1)', border: '0', color: 'inherit', padding: '0 6px' },
  '.cm-panels, .cm-tooltip': {
    color: 'var(--vscode-foreground)',
    backgroundColor: 'var(--vscode-editorWidget-background, #20232a)',
    borderColor: 'var(--vscode-panel-border, oklch(var(--ink) / 0.14))',
  },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--vscode-panel-border, oklch(var(--ink) / 0.14))' },
  '.cm-changedLine, .cm-insertedLine': { backgroundColor: 'var(--code-added) !important' },
  '.cm-deletedChunk': { backgroundColor: 'var(--code-removed) !important' },
  '.cm-changedText': { background: 'var(--code-added-text) !important' },
  '.cm-deletedChunk .cm-deletedText': { background: 'var(--code-removed-text) !important' },
  '.cm-changedLineGutter': { background: 'var(--code-added-mark) !important' },
  '.cm-deletedLineGutter': { background: 'var(--code-removed-mark) !important' },
  '.cm-collapsedLines': {
    color: 'var(--vscode-descriptionForeground, oklch(var(--ink) / 0.6)) !important',
    background: 'oklch(var(--ink) / 0.045) !important',
    fontFamily: 'var(--font-sans)',
  },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { background: 'oklch(var(--ink) / 0.12)', color: 'inherit' },
});

const roomForButtons = EditorView.theme({ '.cm-line, .cm-deletedLine': { paddingRight: '84px' } });

export function openBuffer(content: string, { name, wrap, phrases, label, readOnly, onChange, onMove }: Options): Buffer {
  const { eol, mixed } = lineEnds(content);
  let on: Listener | null = null;
  let scroll: ReturnType<EditorView['scrollSnapshot']> | null = null;
  const language = new Compartment();
  const difference = new Compartment();
  let compared: string | null = null;
  const linesOf = ({ doc, selection }: EditorState) => {
    const { from, to } = selection.main;
    const first = doc.lineAt(from);
    const last = doc.lineAt(to);
    // A selection that ends where a line begins has nothing of it.
    return { from: first.number, to: last.from === to && last.number > first.number ? last.number - 1 : last.number };
  };
  const write = (doc: Text) => doc.sliceString(0, doc.length, eol);

  const view = new EditorView({
    state: EditorState.create({
      doc: content,
      extensions: [
        mixed ? EditorState.lineSeparator.of('\n') : [],
        Prec.high(keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => (on?.onSave(), true) }])),
        basicSetup,
        keymap.of([indentWithTab]),
        indentUnit.of(indentUnitOf(content)),
        language.of([]),
        syntaxHighlighting(highlight),
        look,
        difference.of([]),
        wrap ? EditorView.lineWrapping : [],
        EditorState.readOnly.of(Boolean(readOnly)),
        EditorState.phrases.of(phrases),
        EditorView.contentAttributes.of({ 'aria-label': label }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) onChange();
          if (!u.selectionSet && !u.docChanged) return;
          on?.onSelect(!u.state.selection.main.empty);
          const [was, now] = [linesOf(u.startState), linesOf(u.state)];
          if (was.from !== now.from || was.to !== now.to) onMove?.();
        }),
      ],
    }),
  });
  let saved = view.state.doc;
  let closed = false;
  void LanguageDescription.matchFilename(languages, name)
    ?.load()
    .then((found) => !closed && view.dispatch({ effects: language.reconfigure(found) }))
    // Without colours, then.
    .catch(() => {});

  return {
    text: () => write(view.state.doc),
    dirty: () => !view.state.doc.eq(saved),
    toSave: () => {
      const { doc } = view.state;
      return { content: write(doc), done: () => void (saved = doc) };
    },
    reload: (next) => {
      const ends = lineEnds(next);
      if (ends.eol !== eol || ends.mixed !== mixed) return false;
      // In the editor's own line ends: the positions are counted in those.
      const now = view.state.doc.toString();
      const change = changed(now, mixed ? next : next.replace(/\r\n?/g, '\n'));
      if (change.from !== change.to || change.insert) view.dispatch({ changes: { ...change, insert: view.state.toText(change.insert) } });
      saved = view.state.doc;
      onChange();
      return true;
    },
    show: (parent, listener) => {
      on = listener;
      parent.append(view.dom);
      view.requestMeasure();
      if (scroll) view.dispatch({ effects: scroll });
      listener.onSelect(!view.state.selection.main.empty);
      return () => {
        scroll = view.scrollSnapshot();
        if (on === listener) on = null;
        view.dom.remove();
      };
    },
    goTo: ({ line, text }) => {
      const { doc } = view.state;
      const found = text?.trim() ? doc.toString().indexOf(text.replace(/\r\n/g, '\n')) : -1;
      const at = found >= 0 ? found : line ? doc.line(Math.max(1, Math.min(line, doc.lines))).from : 0;
      scroll = null;
      view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) });
    },
    selected: () => {
      const { from, to, empty } = view.state.selection.main;
      if (empty) return null;
      return { text: view.state.doc.sliceString(from, to), ...linesOf(view.state) };
    },
    lines: () => linesOf(view.state),
    compare: (original, discard) => {
      if (original === compared) return;
      compared = original;
      // Off first: the extension keeps the original it had.
      view.dispatch({ effects: difference.reconfigure([]) });
      if (original === null) return;
      view.dispatch({
        effects: difference.reconfigure([
          unifiedMergeView({
            original: view.state.toText(original),
            collapseUnchanged: {},
            mergeControls: discard
              ? (type, action) => {
                  // There is nothing to accept: what is not put back stays.
                  if (type === 'accept') return document.createElement('span');
                  const button = document.createElement('button');
                  button.className = 'code-tab__discard';
                  button.textContent = discard;
                  button.onclick = (e) => {
                    action(e);
                    // For Ctrl+Z and Ctrl+S; a phone would bring up its keyboard.
                    if (!matchMedia('(pointer: coarse)').matches) view.focus();
                  };
                  return button;
                }
              : false,
          }),
          // Or the buttons would be out of sight, at the end of a long line.
          EditorView.lineWrapping,
          discard ? roomForButtons : [],
        ]),
      });
      // Most of it is folded now: from the first difference.
      scroll = null;
      view.dispatch({ effects: EditorView.scrollIntoView(0, { y: 'start' }) });
    },
    search: () => void openSearchPanel(view),
    focus: () => view.focus(),
    close: () => {
      closed = true;
      view.destroy();
    },
  };
}
