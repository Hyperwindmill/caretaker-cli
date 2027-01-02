// Markdown renderer. Parsing + sanitizing live in ./markdown.ts behind a cache;
// this component is memoized so an unchanged bubble is not even revisited.

import { memo, useContext, useMemo, type KeyboardEvent, type MouseEvent } from 'react';

import { FileLinksContext, linkFiles } from './file_links.js';
import { renderInline, renderMarkdown } from './markdown.js';

export interface MarkdownTextProps {
  content: string;
  /** One line: emphasis, code and links, no blocks. */
  inline?: boolean;
  /** When false (the still-streaming bubble) the parsed HTML is not cached, so
   *  growing prefixes don't evict the settled conversation. Default true. */
  cache?: boolean;
}

export const MarkdownText = memo(function MarkdownText({ content, inline = false, cache = true }: MarkdownTextProps) {
  // Not while it is being written.
  const files = useContext(FileLinksContext);
  const links = cache && !inline ? files : null;
  const html = useMemo(() => {
    if (inline) return renderInline(content);
    const rendered = renderMarkdown(content, cache);
    return links ? linkFiles(rendered, links.find) : rendered;
  }, [content, inline, cache, links]);
  if (inline) return <span dangerouslySetInnerHTML={{ __html: html }} />;

  const open = (e: MouseEvent | KeyboardEvent): void => {
    const link = (e.target as HTMLElement).closest<HTMLElement>('[data-file]');
    if (!link || !links) return;
    e.preventDefault();
    const { file, line } = link.dataset;
    links.open(file!, line ? { line: Number(line) } : undefined);
  };
  return (
    <div
      className="markdown-body"
      onClick={links ? open : undefined}
      onKeyDown={links ? (e) => e.key === 'Enter' && open(e) : undefined}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});
