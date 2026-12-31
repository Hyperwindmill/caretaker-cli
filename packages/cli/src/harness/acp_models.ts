// The model of an ACP session: which ones the agent offers, which one it uses,
// and how to change it. Agents say it in one of two ways: as the session option
// of category `model` (the standard), or in the older `models` of the answer to
// session/new, changed with session/set_model (Gemini CLI).

import type { SessionConfigOption } from '@agentclientprotocol/sdk/unstable';
import type { AcpAgentHandle } from './acp_pool.js';
import { reasoningOf } from './acp_reasoning.js';

export interface AcpModels {
  /** The session option to set; absent for the older way. */
  configId?: string;
  current: string;
  choices: { value: string; name: string; description?: string }[];
}

type Source = {
  configOptions?: SessionConfigOption[] | null;
  models?: { currentModelId?: string; availableModels?: { modelId: string; name: string; description?: string | null }[] } | null;
};

/** What a session's answer (or an update of its options) says of the models. */
export function modelsOf(source: unknown): AcpModels | undefined {
  const { configOptions, models } = (source ?? {}) as Source;
  const option = configOptions?.find((o) => o.category === 'model');
  if (option?.type === 'select') {
    return {
      configId: option.id,
      current: String(option.currentValue ?? ''),
      choices: option.options
        .flatMap((o) => ('options' in o ? o.options : [o]))
        .map((o) => ({ value: o.value, name: o.name, ...(o.description ? { description: o.description } : {}) })),
    };
  }
  if (!models?.availableModels) return undefined;
  return {
    current: models.currentModelId ?? '',
    choices: models.availableModels.map((m) => ({
      value: m.modelId,
      name: m.name,
      ...(m.description ? { description: m.description } : {}),
    })),
  };
}

/** The name of the model in use, '' when the agent does not say. */
export function modelInUse(models: AcpModels | undefined): string {
  if (!models?.current) return '';
  const choice = models.choices.find((c) => c.value === models.current);
  // claude-agent-acp's "Default (recommended)" names the model in its description.
  if (choice?.value === 'default' && choice.description) return choice.description.split(' · ')[0].trim();
  return choice?.name || models.current;
}

/** Put the session on the model `wanted` names, by id or by name; '' gives back
 *  the one it had before caretaker changed it. Only a wish that is not the last
 *  one is acted on, so what the user changes in the agent itself stays. Returns
 *  why the agent keeps its own, when it does. */
export async function applyModel(handle: AcpAgentHandle, wanted: string): Promise<string | undefined> {
  const wish = wanted.trim();
  if (wish === (handle.wishedModel ?? '')) return undefined;
  handle.wishedModel = wish;
  const { models } = handle;
  if (!models) return `The agent does not say which models it has, so "${wish}" was not set.`;
  const name = wish.toLowerCase();
  const value = wish
    ? models.choices.find((c) => [c.value, c.name].some((n) => n.toLowerCase() === name))?.value
    : handle.ownModel;
  if (value === undefined) {
    return wish
      ? `Model "${wish}" is not among the agent's (${models.choices.map((c) => c.value).join(', ')}): it keeps ${modelInUse(models) || 'its own'}.`
      : undefined;
  }
  if (value === models.current) return undefined;
  handle.ownModel ??= models.current;
  const sessionId = handle.acpSessionId!;
  if (models.configId) {
    const res = await handle.conn.agent.request('session/set_config_option', { sessionId, configId: models.configId, value });
    handle.models = modelsOf(res) ?? { ...models, current: value };
    handle.reasoning = reasoningOf(res);
  } else {
    await (handle.conn.agent.request as (method: string, params: unknown) => Promise<unknown>)('session/set_model', {
      sessionId,
      modelId: value,
    });
    handle.models = { ...models, current: value };
  }
  // Each model has its levels: the one chosen is to be set again.
  if (handle.wishedLevel !== undefined) handle.wishedLevel = null;
  return undefined;
}
