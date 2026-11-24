// Prompt caching on Anthropic Messages calls. Each call marks the system prompt, the tools and the
// conversation so far as cache breakpoints, so the next step of the tool loop reads the prefix
// from the cache. Chat Completions providers cache on their own and are left alone.
import type { createAnthropic } from '@ai-sdk/anthropic';

type LanguageModel = ReturnType<ReturnType<typeof createAnthropic>>;
type CallOptions = Parameters<LanguageModel['doStream']>[0];
type ProviderOptions = NonNullable<CallOptions['providerOptions']>;

/** A breakpoint with Anthropic's default lifetime of 5 minutes. */
const CACHE_CONTROL = { type: 'ephemeral' } as const;

function withBreakpoint<T extends { providerOptions?: ProviderOptions }>(item: T): T {
  const options = item.providerOptions;
  return { ...item, providerOptions: { ...options, anthropic: { ...options?.anthropic, cacheControl: CACHE_CONTROL } } };
}

/**
 * The call with three cache breakpoints (Anthropic allows four): the system prompt, the last
 * tool, and the last message. Leaves the call it was given unchanged.
 */
export function addCacheBreakpoints(options: CallOptions): CallOptions {
  const prompt = [...options.prompt];
  // The system prompt is the run of system messages the prompt starts with.
  let system = -1;
  while (prompt[system + 1]?.role === 'system') system++;
  if (system >= 0) prompt[system] = withBreakpoint(prompt[system]!);
  // The newest message ends the prefix that the next step reuses.
  const last = prompt.length - 1;
  if (last > system) prompt[last] = withBreakpoint(prompt[last]!);

  let tools = options.tools;
  const lastTool = tools?.findLastIndex((tool) => tool.type === 'function') ?? -1;
  const tool = tools?.[lastTool];
  if (tools && tool?.type === 'function') {
    tools = [...tools];
    tools[lastTool] = withBreakpoint(tool);
  }
  return { ...options, prompt, tools };
}

/** The Anthropic model, with cache breakpoints added to every call it makes. */
export function withPromptCache(model: LanguageModel): LanguageModel {
  return {
    specificationVersion: model.specificationVersion,
    provider: model.provider,
    modelId: model.modelId,
    supportedUrls: model.supportedUrls,
    doGenerate: (options) => model.doGenerate(addCacheBreakpoints(options)),
    doStream: (options) => model.doStream(addCacheBreakpoints(options)),
  };
}
