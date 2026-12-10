import { describe, expect, it } from 'vitest';
import { imageCharge, imageCostCents, imageWorstCase, REFERENCE_INPUT_TOKENS } from '../image-cost.js';
import { imageModel } from '../image-models.js';

const nb3 = imageModel('google', 'gemini-nano-banana-3')!;
const nb21 = imageModel('google', 'gemini-nano-banana-2.1')!;
const limits = (model: typeof nb3) => ({ imageTokens: model.imageTokens, maxOutputTokens: model.maxOutputTokens });

describe("an image's worst case (contracts/spend.md, \"Images\")", () => {
  it("counts the prompt's bytes ÷ 3, the size's image tokens, and the rest of the output limit as text and thinking", () => {
    const one = imageWorstCase(nb3.rates, limits(nb3), { promptBytes: 300, references: 0, size: '1K' });
    expect(one).toMatchObject({ inputTokens: 100, imageTokens: 1120, textTokens: 65_536 - 1120 });
    // 100 × $1.50 + 64,416 × $7.50 + 1,120 × $30, per million: about $0.517.
    expect(one.cents).toBeCloseTo(((100 * 1.5 + 64_416 * 7.5 + 1120 * 30) / 1_000_000) * 100, 6);
    expect(one.cents).toBeCloseTo(51.69, 1);
    expect(imageWorstCase(nb3.rates, limits(nb3), { promptBytes: 300, references: 0, size: '2K' }).cents).toBeCloseTo(52.95, 1);
    expect(imageWorstCase(nb3.rates, limits(nb3), { promptBytes: 300, references: 0, size: '4K' }).cents).toBeCloseTo(57.67, 1);
  });

  it('counts each reference image at twice the most Google documents for one, and a smaller output limit for Nano Banana 2.1', () => {
    const withRefs = imageWorstCase(nb3.rates, limits(nb3), { promptBytes: 0, references: 4, size: '1K' });
    expect(withRefs.inputTokens).toBe(4 * REFERENCE_INPUT_TOKENS);
    expect(REFERENCE_INPUT_TOKENS).toBe(2 * 2240);
    const smaller = imageWorstCase(nb21.rates, limits(nb21), { promptBytes: 0, references: 0, size: '1K' });
    expect(smaller.textTokens).toBe(32_768 - 1120);
    expect(smaller.cents).toBeLessThan(imageWorstCase(nb3.rates, limits(nb3), { promptBytes: 0, references: 0, size: '1K' }).cents);
  });
});

describe("an image's charge", () => {
  const usage = { inputTokens: 120, textTokens: 230, imageTokens: 1120 };

  it('costs what the answer used: input, text and thinking, and the image, each at its rate', () => {
    // 120 × 1.5 + 230 × 7.5 + 1,120 × 30 = 35,505 micro-dollars.
    expect(imageCostCents(nb3.rates, usage)).toBeCloseTo(3.5505, 6);
  });

  it('charges nothing for a call that never went out or that Google refused, and the worst case without usage', () => {
    expect(imageCharge(nb3.rates, { sent: false, refused: false, usage: null, worstCents: 51 })).toEqual({ chargeCents: 0, costCents: null });
    expect(imageCharge(nb3.rates, { sent: true, refused: true, usage: null, worstCents: 51 })).toEqual({ chargeCents: 0, costCents: null });
    expect(imageCharge(nb3.rates, { sent: true, refused: false, usage: null, worstCents: 51 })).toEqual({ chargeCents: 51, costCents: null });
    const paid = imageCharge(nb3.rates, { sent: true, refused: false, usage, worstCents: 51 });
    expect(paid.chargeCents).toBeCloseTo(3.5505, 6);
    expect(paid.costCents).toBeCloseTo(3.5505, 6);
  });
});
