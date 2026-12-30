import type { ProviderConfig } from 'caretaker-types';

type ProviderType = NonNullable<ProviderConfig['type']>;

/** What the user picks in the form. Grok is OpenAI's API at another address, so
 *  it is saved as `openai-responses` and told apart by its endpoint. */
export type ProviderKind = ProviderType | 'grok';

/** The address that comes with the kinds that are one company's API. */
export const DEFAULT_URLS: Partial<Record<ProviderKind, string>> = {
  'openai-responses': 'https://api.openai.com',
  grok: 'https://api.grok.com',
  anthropic: 'https://api.anthropic.com',
};

export const typeOf = (kind: ProviderKind): ProviderType => (kind === 'grok' ? 'openai-responses' : kind);

export function kindOf({ type = 'openai', endpoint }: Pick<ProviderConfig, 'type' | 'endpoint'>): ProviderKind {
  return type === 'openai-responses' && /^https?:\/\/([^/]+\.)?(grok\.com|x\.ai)(:\d+)?(\/|$)/i.test(endpoint.trim())
    ? 'grok'
    : type;
}
