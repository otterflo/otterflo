import { describe, expect, it } from 'vitest';
import { IMAGE_CATALOG } from '../../../model-providers/lib/routing-catalog.js';
import { EFFORTS } from '../../../runs/lib/effort.js';
import { ASPECT_RATIOS, IMAGE_MODELS, imageModel, isAspectRatio, isImageSize, sizeForEffort, thinkingForEffort } from '../image-models.js';

describe('the image models (contracts/model-routing.md, "Images")', () => {
  it("prices Nano Banana 3 and 2.1 as Google's paid tier does, image tokens by size", () => {
    expect(imageModel('google', 'gemini-nano-banana-3')).toMatchObject({
      name: 'Nano Banana 3',
      rates: { input: 1.5, output: 7.5, image: 30 },
      imageTokens: { '1K': 1120, '2K': 1680, '4K': 3780 },
      maxOutputTokens: 65_536,
    });
    expect(imageModel('google', 'gemini-nano-banana-2.1')).toMatchObject({ rates: { input: 1.5, output: 7.5, image: 30 }, maxOutputTokens: 32_768 });
    // An image at each size, at the image rate: Google's per-image prices.
    const nb3 = imageModel('google', 'gemini-nano-banana-3')!;
    expect((nb3.imageTokens['1K'] * nb3.rates.image) / 1_000_000).toBeCloseTo(0.0336, 6);
    expect((nb3.imageTokens['2K'] * nb3.rates.image) / 1_000_000).toBeCloseTo(0.0504, 6);
    expect((nb3.imageTokens['4K'] * nb3.rates.image) / 1_000_000).toBeCloseTo(0.1134, 6);
    expect(imageModel('google', 'gemini-4-hydrogen')).toBeNull();
    expect(imageModel('openai', 'gemini-nano-banana-3')).toBeNull();
  });

  it('ranks only models it prices, the same at every effort: Nano Banana 3 first', () => {
    for (const effort of EFFORTS) {
      expect(IMAGE_CATALOG[effort]).toEqual(['google/gemini-nano-banana-3', 'google/gemini-nano-banana-2.1']);
      for (const key of IMAGE_CATALOG[effort]) {
        const [provider, id] = key.split('/') as [string, string];
        expect(imageModel(provider, id), key).not.toBeNull();
      }
    }
    expect(IMAGE_MODELS.every((model) => model.provider === 'google')).toBe(true);
  });

  it('sizes an image by the effort: Low and Medium 1K, High and Extra high 2K, Max and Ultra 4K', () => {
    expect(EFFORTS.map((effort) => [effort, sizeForEffort(effort)])).toEqual([
      ['low', '1K'],
      ['medium', '1K'],
      ['high', '2K'],
      ['xhigh', '2K'],
      ['max', '4K'],
      ['ultra', '4K'],
    ]);
  });

  it("thinks minimally at Low, at the model's default from Medium, and at high from Extra high, never past the default through the cloud", () => {
    expect(EFFORTS.map((effort) => thinkingForEffort(effort, false))).toEqual(['minimal', null, null, 'high', 'high', 'high']);
    expect(EFFORTS.map((effort) => thinkingForEffort(effort, true))).toEqual(['minimal', null, null, null, null, null]);
  });

  it('takes the sizes and shapes Google documents, never 8K', () => {
    expect(isImageSize('2K')).toBe(true);
    expect(isImageSize('8K')).toBe(false);
    expect(isImageSize('512')).toBe(false);
    expect(ASPECT_RATIOS).toContain('21:9');
    expect(isAspectRatio('16:9')).toBe(true);
    expect(isAspectRatio('16:10')).toBe(false);
  });
});
