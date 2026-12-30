// The server writes its errors and its task notes in English and adds a code
// (cli `lib/coded.ts`). Here the English is replaced by the GUI's language; what
// follows it, such as the output of a command, stays as it came.

import i18n from './i18n/index.js';

export interface Coded {
  code?: string | null;
  params?: Record<string, string | number> | null;
}

/** `text` as it came when the code is missing or unknown, or when another
 *  version of caretaker worded it differently. */
export function serverText(text: string, by: Coded): string {
  const key = `server.${by.code}` as 'server.task.archived';
  if (!by.code || !i18n.exists(key)) return text;
  const params = by.params ?? {};
  const english = String(i18n.t(key, { ...params, lng: 'en' }));
  return text.startsWith(english) ? `${String(i18n.t(key, params))}${text.slice(english.length)}` : text;
}

/** The `error` of a JSON answer, undefined when there is none. */
export function errorOf(body: unknown): string | undefined {
  const { error, ...by } = (body ?? {}) as Coded & { error?: unknown };
  return typeof error === 'string' && error ? serverText(error, by) : undefined;
}

/** What a route that refuses in plain text said. */
export async function refusalOf(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    return serverText(text, JSON.parse(decodeURIComponent(res.headers.get('x-caretaker-message') ?? '')));
  } catch {
    return text;
  }
}
