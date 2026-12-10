// Auto's curated catalog (contracts/model-routing.md, "The catalog"): for each class of work and
// each effort, the known models best first, and the thinking levels each model takes through the
// model proxy. Only models of the runner's price table are here (apps/runner/src/prices.rs); a
// test keeps the two in step. Framework-free.
import type { Effort } from '../../runs/lib/effort.js';
import type { RunModel } from '../../runs/lib/run-types.js';

/** The model ref that means Auto: the built-in agent picks the model for each request. */
export const AUTO_MODEL = { provider: 'auto', id: 'auto' } as const;
export const AUTO_NAME = 'Auto';

export function isAutoModel(model: { provider?: string | null; id?: string | null } | null | undefined): boolean {
  return !!model && model.provider === AUTO_MODEL.provider && model.id === AUTO_MODEL.id;
}

/** Why another agent can't run on Auto: the built-in agent's router picks the models. */
export function autoOnlyMessage(agentName: string): string {
  return `Auto picks the model for Otterflo's built-in agent only, so ${agentName} can't run on it. Pick a model.`;
}

/**
 * The kinds of work Auto tells apart in a run's messages. Making an image is a class of its own
 * (`IMAGE_CATALOG`), which `generate_image` routes in the API: it is never in a run's table.
 */
export const ROUTE_CLASSES = ['quick', 'writing', 'analysis', 'reasoning', 'design', 'vision'] as const;
export type RouteClass = (typeof ROUTE_CLASSES)[number];

/**
 * The image class (contracts/model-routing.md, "Images"): the models that make images, best first,
 * at each effort. Effort sets the image's size and the model's thinking (src/images/lib/image-models.ts),
 * not the model: Nano Banana 3 leads everywhere, and Nano Banana 2.1 (the same price, up to 4K) is
 * there when the first is overloaded or unavailable. Both are Google's, paid tier only, read
 * 2026-12-09 from aistudio.google.com/docs (models, pricing, image-generation).
 */
export const IMAGE_CLASS = 'image' as const;
const NANO_BANANA_3 = 'google/gemini-nano-banana-3';
const NANO_BANANA_2_1 = 'google/gemini-nano-banana-2.1';
const IMAGE_MODELS_RANKED = [NANO_BANANA_3, NANO_BANANA_2_1];
export const IMAGE_CATALOG: Record<Effort, readonly string[]> = {
  low: IMAGE_MODELS_RANKED,
  medium: IMAGE_MODELS_RANKED,
  high: IMAGE_MODELS_RANKED,
  xhigh: IMAGE_MODELS_RANKED,
  max: IMAGE_MODELS_RANKED,
  ultra: IMAGE_MODELS_RANKED,
};

/** Pi's thinking levels that Otterflo uses. */
export const THINKING_LEVELS = ['off', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

/**
 * The thinking levels each model takes as the model proxy calls it, lowest first
 * (contracts/model-routing.md, "Effort on each model family"), as the providers document them
 * and Pi 1.7.0's catalog maps them (read 2026-12-09):
 * - Claude 5.5 and Fable 5.2: adaptive thinking, `output_config.effort` low to max.
 * - OpenAI's GPT-6 family: `reasoning_effort` low to max; Terra, Luna and GPT-6 Sol can also turn it off.
 * - Gemini, through its OpenAI-compatible endpoint: `reasoning_effort` low, medium, high. Hydrogen's
 *   `xhigh` is in Gemini's own API only.
 * - Mistral Large 4: low, medium, high. Mistral Small 4: reasoning off or high.
 */
export const THINKING_SUPPORT: Record<string, readonly ThinkingLevel[]> = {
  'anthropic/claude-fable-5-2': ['low', 'medium', 'high', 'xhigh', 'max'],
  'anthropic/claude-opus-5-5': ['low', 'medium', 'high', 'xhigh', 'max'],
  'anthropic/claude-sonnet-5-5': ['low', 'medium', 'high', 'xhigh', 'max'],
  'anthropic/claude-haiku-5-5': ['low', 'medium', 'high', 'xhigh', 'max'],
  'openai/gpt-6.2-astra': ['low', 'medium', 'high', 'xhigh', 'max'],
  'openai/gpt-6.2-sol': ['low', 'medium', 'high', 'xhigh', 'max'],
  'openai/gpt-6.1-sol': ['low', 'medium', 'high', 'xhigh', 'max'],
  'openai/gpt-6.1-terra': ['off', 'low', 'medium', 'high', 'xhigh', 'max'],
  'openai/gpt-6-luna': ['off', 'low', 'medium', 'high', 'xhigh', 'max'],
  'openai/gpt-6-sol': ['off', 'low', 'medium', 'high', 'xhigh', 'max'],
  'google/gemini-4-hydrogen': ['low', 'medium', 'high'],
  'google/gemini-4-carbon': ['low', 'medium', 'high'],
  'google/gemini-4-argon': ['low', 'medium', 'high'],
  'google/gemini-3.8-flash': ['low', 'medium', 'high'],
  'mistral/mistral-large-4': ['low', 'medium', 'high'],
  'mistral/mistral-small-2603': ['high'],
};

const FABLE = 'anthropic/claude-fable-5-2';
const OPUS = 'anthropic/claude-opus-5-5';
const SONNET = 'anthropic/claude-sonnet-5-5';
const HAIKU = 'anthropic/claude-haiku-5-5';
const ASTRA = 'openai/gpt-6.2-astra';
const SOL = 'openai/gpt-6.2-sol';
const TERRA = 'openai/gpt-6.1-terra';
const LUNA = 'openai/gpt-6-luna';
const HYDROGEN = 'google/gemini-4-hydrogen';
const CARBON = 'google/gemini-4-carbon';
const ARGON = 'google/gemini-4-argon';
const FLASH = 'google/gemini-3.8-flash';
const LARGE = 'mistral/mistral-large-4';
const SMALL = 'mistral/mistral-small-2603';

/** The strongest at the top: Ultra's list for every class. */
const TOP = [FABLE, ASTRA, OPUS, CARBON];
const SMALL_MODELS = [HAIKU, LUNA, FLASH, SMALL];

/**
 * class -> effort -> models, best first (contracts/model-routing.md, "Ranking rules"):
 * 1. Effort sets the tier: Low the small models (a mid one for reasoning and design), Medium the
 *    balanced ones, High and Extra high the strong ones, Max and Ultra the strongest.
 * 2. Within a tier, the class decides the order: writing and design favor Claude, analysis and
 *    reasoning the deepest thinkers, vision the models with the best image reading, quick the
 *    fastest and cheapest. Quick stays a tier lower than the effort until Ultra.
 * 3. After the class's first choices come the other providers' nearest models, so a workspace
 *    with any one provider still gets a model of the right tier.
 */
export const ROUTING_CATALOG: Record<RouteClass, Record<Effort, readonly string[]>> = {
  quick: {
    low: SMALL_MODELS,
    medium: SMALL_MODELS,
    high: [HAIKU, LUNA, FLASH, SONNET, TERRA, SMALL],
    xhigh: [SONNET, TERRA, HYDROGEN, LARGE, HAIKU],
    max: [SONNET, SOL, HYDROGEN, LARGE],
    ultra: TOP,
  },
  writing: {
    low: [HAIKU, LUNA, FLASH, SMALL],
    medium: [SONNET, SOL, HYDROGEN, LARGE, TERRA],
    high: [SONNET, SOL, HYDROGEN, OPUS, LARGE],
    xhigh: [OPUS, SOL, CARBON, SONNET, LARGE],
    max: [OPUS, ASTRA, CARBON, FABLE],
    ultra: TOP,
  },
  analysis: {
    low: [HAIKU, LUNA, FLASH, SMALL],
    medium: [SONNET, SOL, HYDROGEN, TERRA, LARGE],
    high: [OPUS, SOL, CARBON, ARGON, SONNET],
    xhigh: [OPUS, ASTRA, CARBON, ARGON],
    max: [FABLE, ASTRA, OPUS, CARBON],
    ultra: TOP,
  },
  reasoning: {
    low: [SONNET, TERRA, HYDROGEN, LARGE, HAIKU],
    medium: [OPUS, SOL, CARBON, ARGON, SONNET],
    high: [OPUS, ASTRA, CARBON, ARGON],
    xhigh: [FABLE, ASTRA, OPUS, CARBON],
    max: [FABLE, ASTRA, OPUS, CARBON],
    ultra: TOP,
  },
  design: {
    low: [SONNET, TERRA, HYDROGEN, HAIKU, LARGE],
    medium: [SONNET, OPUS, SOL, HYDROGEN, LARGE],
    high: [OPUS, SOL, CARBON, SONNET],
    xhigh: [OPUS, ASTRA, CARBON],
    max: [FABLE, OPUS, ASTRA, CARBON],
    ultra: TOP,
  },
  vision: {
    low: [HAIKU, FLASH, LUNA, SMALL],
    medium: [SONNET, HYDROGEN, SOL, LARGE],
    high: [OPUS, CARBON, SOL, SONNET],
    xhigh: [OPUS, CARBON, ASTRA],
    max: [FABLE, ASTRA, OPUS, CARBON],
    ultra: TOP,
  },
};

/** The level each effort aims for; Ultra is the most a model takes. */
const TARGET: Record<Effort, ThinkingLevel> = { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max', ultra: 'max' };
/** Quick work thinks a step less, until Ultra. */
const QUICK_TARGET: Record<Effort, ThinkingLevel> = { low: 'low', medium: 'low', high: 'medium', xhigh: 'high', max: 'xhigh', ultra: 'max' };

const rank = (level: ThinkingLevel) => THINKING_LEVELS.indexOf(level);

/**
 * The thinking level for a model at an effort, within what the model takes: the target, else the
 * nearest level below it, else the lowest above it. A model Otterflo knows nothing about gets the
 * target as it is (Pi clamps it again to what the model takes).
 */
export function thinkingFor(model: RunModel, effort: Effort, routeClass?: RouteClass): ThinkingLevel {
  const target = (routeClass === 'quick' ? QUICK_TARGET : TARGET)[effort];
  const levels = THINKING_SUPPORT[`${model.provider}/${model.id}`];
  if (!levels?.length) return target;
  const below = levels.filter((level) => rank(level) <= rank(target) && level !== 'off');
  if (below.length) return below[below.length - 1]!;
  return levels.find((level) => rank(level) > rank(target)) ?? levels[levels.length - 1]!;
}
