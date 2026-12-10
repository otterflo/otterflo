// The image models generate_image can use (contracts/model-routing.md, "Images"), with what they
// cost and what they take: Google's own docs, read 2026-12-09 (aistudio.google.com/docs: pricing,
// models/gemini-nano-banana-3, models/gemini-nano-banana-2.1, image-generation). The runner never
// calls an image model, so its price table (apps/runner/src/prices.rs) has none: this table is the
// one the API counts with. Never guess a price; leave a model out instead. Framework-free.
// Type imports only: the environment's schema reads this table (INCLUDED_IMAGE_MODELS).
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

const GOOGLE_IMAGE_TOKENS: Record<ImageSize, number> = { '1K': 1120, '2K': 1680, '4K': 3780 };

/** Google Gemini API, paid tier (neither has a free tier): https://aistudio.google.com/docs/pricing. */
export const IMAGE_MODELS: readonly ImageModel[] = [
  {
    provider: 'google',
    id: 'gemini-nano-banana-3',
    name: 'Nano Banana 3',
    rates: { input: 1.5, output: 7.5, image: 30 },
    imageTokens: GOOGLE_IMAGE_TOKENS,
    maxOutputTokens: 65_536,
  },
  {
    provider: 'google',
    id: 'gemini-nano-banana-2.1',
    name: 'Nano Banana 2.1',
    rates: { input: 1.5, output: 7.5, image: 30 },
    imageTokens: GOOGLE_IMAGE_TOKENS,
    maxOutputTokens: 32_768,
  },
];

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
