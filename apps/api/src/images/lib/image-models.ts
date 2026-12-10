// The image models generate_image can use (contracts/model-routing.md, "Images"), with what they
// cost and what they take: Otterflo's price table (packages/model-prices/prices.json, `imageModels`),
// from Google's own docs (aistudio.google.com/docs: pricing, the models' pages, image-generation).
// The API alone prices image calls; the runner never calls an image model. Never guess a price;
// leave a model out instead. Framework-free.
// Type imports and the price table's plain JavaScript only: the environment's schema reads this
// table (INCLUDED_IMAGE_MODELS).
import PRICES from '@otterflo/model-prices';
import type { Effort } from '../../runs/lib/effort.js';

/** The sizes an agent may ask for. Nano Banana 3 also makes 8K, which Otterflo never asks for. */
export const IMAGE_SIZES = ['1K', '2K', '4K'] as const;
export type ImageSize = (typeof IMAGE_SIZES)[number];

/** The aspect ratios Google's Interactions API takes (`response_format.aspect_ratio`). */
export const ASPECT_RATIOS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', '1:4', '4:1', '1:8', '8:1'] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number];

/** The thinking levels these models take (`generation_config.thinking_level`); `medium` is their default. */
export type ImageThinking = 'minimal' | 'medium' | 'high';

/** US dollars per million tokens. */
export interface ImageRates {
  input: number;
  /** Text and thinking. */
  output: number;
  /** The image's own tokens. */
  image: number;
}

export interface ImageModel {
  provider: 'google';
  id: string;
  name: string;
  rates: ImageRates;
  /** What one image of each size counts as, in image tokens. */
  imageTokens: Record<ImageSize, number>;
  /**
   * The most a call writes, image, text and thinking together. Google's image models take no
   * `max_output_tokens`, so this is the only bound on a call's worst case.
   */
  maxOutputTokens: number;
}

/** Display names. A model the table adds without one shows its id. */
const IMAGE_MODEL_NAMES: Record<string, string> = {
  'gemini-nano-banana-3': 'Nano Banana 3',
  'gemini-nano-banana-2.1': 'Nano Banana 2.1',
};

/** Google's image models in the price table (Gemini API, paid tier: neither has a free tier), best first. */
export const IMAGE_MODELS: readonly ImageModel[] = PRICES.imageModels
  .filter((model) => model.provider === 'google')
  .map((model) => ({
    provider: 'google',
    id: model.id,
    name: IMAGE_MODEL_NAMES[model.id] ?? model.id,
    rates: { input: model.rates.input, output: model.rates.output, image: model.rates.image },
    imageTokens: { '1K': model.imageTokens['1K'], '2K': model.imageTokens['2K'], '4K': model.imageTokens['4K'] },
    maxOutputTokens: model.maxOutputTokens,
  }));

const BY_KEY = new Map(IMAGE_MODELS.map((model) => [`${model.provider}/${model.id}`, model]));

/** An image model by `<provider>/<id>`, or null for one Otterflo doesn't know. */
export function imageModel(provider: string, id: string): ImageModel | null {
  return BY_KEY.get(`${provider}/${id}`) ?? null;
}

/** The size an image is made at when the agent names none: Low and Medium 1K, High and Extra high 2K, Max and Ultra 4K. */
export function sizeForEffort(effort: Effort): ImageSize {
  if (effort === 'low' || effort === 'medium') return '1K';
  if (effort === 'high' || effort === 'xhigh') return '2K';
  return '4K';
}

/**
 * How hard the image model thinks at an effort: Low `minimal`, Medium and High the model's own
 * default (null: nothing sent), Extra high and above `high`. Through Otterflo Cloud it never goes
 * past the default: the cloud's edge closes a request that sends nothing back for about 100
 * seconds, and a 4K image at `high` can take minutes.
 */
export function thinkingForEffort(effort: Effort, throughCloud: boolean): ImageThinking | null {
  if (effort === 'low') return 'minimal';
  if (effort === 'medium' || effort === 'high' || throughCloud) return null;
  return 'high';
}

export const isImageSize = (value: unknown): value is ImageSize => typeof value === 'string' && (IMAGE_SIZES as readonly string[]).includes(value);
export const isAspectRatio = (value: unknown): value is AspectRatio => typeof value === 'string' && (ASPECT_RATIOS as readonly string[]).includes(value);
