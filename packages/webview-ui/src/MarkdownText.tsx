// Markdown renderer. Parsing + sanitizing live in ./markdown.ts behind a cache;
// this component is memoized so an unchanged bubble is not even revisited.

import { memo } from 'react';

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
  if (inline) return <span dangerouslySetInnerHTML={{ __html: renderInline(content) }} />;
  const html = renderMarkdown(content, cache);

  return <div className="markdown-body" dangerouslySetInnerHTML={{ __html: html }} />;
});
