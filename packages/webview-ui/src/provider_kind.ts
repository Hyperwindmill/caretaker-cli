import type { ProviderConfig } from 'caretaker-types';

type ProviderType = NonNullable<ProviderConfig['type']>;

/** What the user picks in the form. Grok and Gemini are OpenAI's APIs at another
 *  address, so they are saved with those types and told apart by the endpoint. */
export type ProviderKind = ProviderType | 'grok' | 'gemini';

/** The address that comes with the kinds that are one company's API. */
export const DEFAULT_URLS: Partial<Record<ProviderKind, string>> = {
  'openai-responses': 'https://api.openai.com',
  grok: 'https://api.grok.com',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  anthropic: 'https://api.anthropic.com',
};

export function typeOf(kind: ProviderKind): ProviderType {
  if (kind === 'grok') return 'openai-responses';
  return kind === 'gemini' ? 'openai' : kind;
}

const isHost = (endpoint: string, host: RegExp): boolean => {
  try {
    return host.test(new URL(endpoint.trim()).hostname);
  } catch {
    return false;
  }
};

export function kindOf({ type = 'openai', endpoint }: Pick<ProviderConfig, 'type' | 'endpoint'>): ProviderKind {
  if (type === 'openai-responses' && isHost(endpoint, /(^|\.)(grok\.com|x\.ai)$/)) return 'grok';
  if (type === 'openai' && isHost(endpoint, /^generativelanguage\.googleapis\.com$/)) return 'gemini';
  return type;
}
