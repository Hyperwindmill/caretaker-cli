// The paths of files written in a message, as links that open them beside the
// chat. Only those of files that exist: everything else stays as it was.

import { createContext } from 'react';
import { pathInFolder } from './code_files.js';
import type { Place } from './editor/editor.js';

export interface FileLinks {
  find: (written: string) => { path: string; line?: number } | null;
  open: (path: string, place?: Place) => void;
}

export const FileLinksContext = createContext<FileLinks | null>(null);

/** `a.ts:12`, `a.ts:12:5`, `a.ts:12-30`, `a.ts#L12-L30`, `a.ts(12,5)`. */
const PLACE = /(?::(\d+)(?::\d+|[-–]\d+)?|#L(\d+)(?:C\d+)?(?:-L?\d+(?:C\d+)?)?|\((\d+)(?:,\s?\d+)?\))$/;

/** By the folder's list of names. A path may also be written from further down, when only one file ends so. */
export function fileFinder(names: readonly string[], dir: string): FileLinks['find'] {
  const known = new Set(names);
  const byName = new Map<string, string[]>();
  for (const path of names) {
    const own = path.slice(path.lastIndexOf('/') + 1);
    const same = byName.get(own);
    if (same) same.push(path);
    else byName.set(own, [path]);
  }
  const find = (written: string): string | null => {
    const path = pathInFolder(written, dir);
    if (!path) return null;
    if (known.has(path)) return path;
    // Written whole, it is that one or none.
    if (/^(\/|\.|[A-Za-z]:)/.test(written)) return null;
    const ending = byName.get(path.slice(path.lastIndexOf('/') + 1))?.filter((p) => p.endsWith(`/${path}`));
    return ending?.length === 1 ? ending[0] : null;
  };
  return (written) => {
    const exact = find(written);
    if (exact) return { path: exact };
    const place = PLACE.exec(written);
    const path = place && find(written.slice(0, place.index));
    return path ? { path, line: Number(place[1] ?? place[2] ?? place[3]) } : null;
  };
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const plain = (html: string) => html.replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e]);
const escaped = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const opening = ({ path, line }: { path: string; line?: number }) =>
  `<a class="file-link" role="link" tabindex="0" title="${escaped(path)}" data-file="${escaped(path)}"${line ? ` data-line="${line}"` : ''}>`;

/** On HTML already cleaned. Code blocks are left alone. */
export function linkFiles(html: string, find: FileLinks['find']): string {
  let out = '';
  /** What we are in: nothing of it is looked at, but inline code is, whole. */
  let pre = 0;
  let link = 0;
  let code = 0;
  for (const part of html.split(/(<[^>]*>)/)) {
    const tag = /^<(\/?)(pre|a|code)\b/i.exec(part);
    if (tag) {
      const step = tag[1] ? -1 : 1;
      const name = tag[2].toLowerCase();
      if (name === 'pre') pre += step;
      else if (name === 'code') code += step;
      else {
        link += step;
        const href = step > 0 && /\shref\s*=\s*"([^"]*)"/i.exec(part)?.[1];
        const found = href && !/^(#|[a-z][a-z\d+.-]+:)/i.test(href) ? find(decoded(plain(href))) : null;
        if (found) {
          out += opening(found);
          continue;
        }
      }
      out += part;
    } else if (!part || part.startsWith('<') || pre > 0 || link > 0) out += part;
    else if (code > 0) out += linked(part, find);
    else {
      out += part
        .split(/(\s+)/)
        .map((word) => {
          // Cheap, before looking: a name has a dot or a slash in it.
          if (!/[./\\]/.test(word)) return word;
          const [, before, inside, after] = /^((?:[("'[«“‘]|&quot;|&#39;|&lt;)*)(.*?)((?:[.,;:!?)"'\]»”’…]|&quot;|&#39;|&gt;)*)$/.exec(word)!;
          // `a.ts(12)` ends with what was taken for the end of a sentence.
          const closed = after.startsWith(')') && inside.includes('(') ? 1 : 0;
          return before + linked(inside + after.slice(0, closed), find) + after.slice(closed);
        })
        .join('');
    }
  }
  return out;
}

function linked(html: string, find: FileLinks['find']): string {
  const found = find(plain(html).trim());
  return found ? `${opening(found)}${html}</a>` : html;
}

function decoded(href: string): string {
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}
