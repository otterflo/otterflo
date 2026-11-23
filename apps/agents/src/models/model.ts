import type { MastraModelConfig } from '@mastra/core/llm';
import type { RunContext } from '../protocol.js';
import { clipText } from '../text.js';

/** A problem the person can fix; its message is shown with the failed run. */
export class RunError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RunError';
  }
}

const LABELS: Record<string, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  mistral: 'Mistral',
  'openai-compatible': 'OpenAI-compatible',
};

/** Development keys from apps/agents/.env, used when the workspace has no provider for the model. */
export interface DevKeys {
  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
}

/**
 * The key a run's model calls use: the workspace's. The development key serves only a model the
 * workspace has no provider for, at the provider's own address: never a workspace that added
 * its own provider, and never an address a workspace chose. Throws RunError when the workspace's
 * key is stored but can't be read.
 */
export function modelKey(model: RunContext['model'], devKeys: DevKeys): string | null {
  const label = LABELS[model.provider] ?? model.provider;
  if (model.keyUnreadable) {
    throw new RunError(`The ${label} key saved for this workspace can't be read, so the run can't call the model. An owner or admin can add the key again under model providers.`);
  }
  if (model.apiKey) return model.apiKey;
  if (model.providerId || model.baseUrl) return null;
  const devKey = model.provider === 'anthropic' ? devKeys.ANTHROPIC_API_KEY : model.provider === 'openai' ? devKeys.OPENAI_API_KEY : undefined;
  return devKey || null;
}

/** The model, the key and the address a run uses, for the agent's model router. */
export function modelFor(model: RunContext['model'], devKeys: DevKeys): MastraModelConfig {
  const label = LABELS[model.provider] ?? model.provider;
  const apiKey = modelKey(model, devKeys);
  switch (model.provider) {
    case 'anthropic':
    case 'openai':
    case 'google':
    case 'mistral':
      if (!apiKey) {
        throw new RunError(`There is no ${label} key for this workspace. An owner or admin can add ${label} under model providers.`);
      }
      // OpenAI through a proxy speaks the OpenAI-compatible API at its own address.
      if (model.provider === 'openai' && model.baseUrl) return { providerId: 'openai', modelId: model.id, url: model.baseUrl, apiKey };
      return { providerId: model.provider, modelId: model.id, apiKey };
    case 'openai-compatible':
      if (!model.baseUrl) throw new RunError('This OpenAI-compatible provider has no address. Add it again with its base URL.');
      // Local servers often take no key; the client still sends one.
      return { providerId: 'openai-compatible', modelId: model.id, url: model.baseUrl, apiKey: apiKey ?? 'none' };
    default:
      throw new RunError(`Otterflo doesn't know the model provider "${model.provider}".`);
  }
}

/** A model provider's error, said plainly. Never includes the key. */
export function describeModelError(error: unknown, model: RunContext['model']): string {
  const label = LABELS[model.provider] ?? model.provider;
  const status = (error as { statusCode?: unknown; status?: unknown } | null)?.statusCode ?? (error as { status?: unknown } | null)?.status;
  if (status === 401 || status === 403) return `${label} refused the key. Check the key under model providers.`;
  if (status === 404) return `${label} doesn't know the model ${model.id}.`;
  if (status === 429) return `${label} is limiting requests for this key. Try again later.`;
  if (typeof status === 'number' && status >= 500) return `${label} had a problem (${status}). Try again later.`;
  const message = error instanceof Error ? error.message : String(error);
  return `The call to ${label} failed: ${clipText(message.split('\n')[0]!, 300)}`;
}
