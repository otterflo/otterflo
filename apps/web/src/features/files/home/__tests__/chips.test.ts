import { describe, expect, it } from "vitest";
import { CHIP_MIN, fitChips, ROW_CHIPS, unmeasuredFit, type ChipSpace } from "../chips";

// Whole chips as a row measures them: "Spring launch brief.md" is wide, "press-kit.md" narrower. "+N" is 16px, chips 6px apart.
const BRIEF = 150;
const PRESS = 92;
const space = (available: number, patch: Partial<ChipSpace> = {}): ChipSpace => ({ available, widths: [BRIEF, PRESS], total: 2, moreWidth: 16, gap: 6, minChip: CHIP_MIN, ...patch });

describe("a row's file chips", () => {
  it("show whole while there's room", () => {
    expect(fitChips(space(400))).toEqual({ shown: 2, more: 0, cap: null });
    expect(fitChips(space(BRIEF + 6 + PRESS))).toEqual({ shown: 2, more: 0, cap: null });
  });

  it("shrink the widest first, so a short name stays whole", () => {
    // 194 for the chips: press-kit.md keeps its 92, the brief gets the other 102.
    expect(fitChips(space(200))).toEqual({ shown: 2, more: 0, cap: 102 });
    // Two long names give up space alike.
    expect(fitChips(space(166, { widths: [150, 140] }))).toEqual({ shown: 2, more: 0, cap: 80 });
  });

  it("go down to the minimum, and fold into +N rather than get narrower", () => {
    expect(CHIP_MIN).toBe(72);
    expect(fitChips(space(150))).toEqual({ shown: 2, more: 0, cap: 72 });
    // Two chips would be 71px each: the second folds into "+1", and the first takes the room.
    expect(fitChips(space(149))).toEqual({ shown: 1, more: 1, cap: 127 });
  });

  it("go when not even one fits: nothing follows the sentence, which already counts the files", () => {
    // One chip at the minimum, then "+1": 72 + 6 + 16.
    expect(fitChips(space(94))).toEqual({ shown: 1, more: 1, cap: 72 });
    expect(fitChips(space(93))).toEqual({ shown: 0, more: 0, cap: null });
    // Room for "+2" alone shows nothing: "+N" only follows a chip.
    expect(fitChips(space(60))).toEqual({ shown: 0, more: 0, cap: null });
    expect(fitChips(space(16))).toEqual({ shown: 0, more: 0, cap: null });
    expect(fitChips(space(0))).toEqual({ shown: 0, more: 0, cap: null });
  });

  it("put +N only after a chip, for the files after it", () => {
    const photos = { widths: [84, 84], total: 6 };
    expect(fitChips(space(106, photos))).toEqual({ shown: 1, more: 5, cap: null });
    expect(fitChips(space(94, photos))).toEqual({ shown: 1, more: 5, cap: 72 });
    expect(fitChips(space(93, photos))).toEqual({ shown: 0, more: 0, cap: null });
  });

  it("are at most two, with +N for the rest and room kept for it", () => {
    expect(ROW_CHIPS).toBe(2);
    const photos = { widths: [84, 84], total: 6 };
    expect(fitChips(space(1000, photos))).toEqual({ shown: 2, more: 4, cap: null });
    // 84 + 6 + 84, then 6 and "+4".
    expect(fitChips(space(196, photos))).toEqual({ shown: 2, more: 4, cap: null });
    expect(fitChips(space(195, photos))).toEqual({ shown: 2, more: 4, cap: 83 });
  });

  it("never cut a chip that is already narrower than the minimum: it shows whole, folds or goes", () => {
    const short = { widths: [56, 56] };
    expect(fitChips(space(118, short))).toEqual({ shown: 2, more: 0, cap: null });
    expect(fitChips(space(117, short))).toEqual({ shown: 1, more: 1, cap: null });
    // 56 + 6 + 16.
    expect(fitChips(space(78, short))).toEqual({ shown: 1, more: 1, cap: null });
    expect(fitChips(space(77, short))).toEqual({ shown: 0, more: 0, cap: null });
  });

  it("start as the first two whole chips and +N before anything is measured", () => {
    expect(unmeasuredFit(2)).toEqual({ shown: 2, more: 0, cap: null });
    expect(unmeasuredFit(6)).toEqual({ shown: 2, more: 4, cap: null });
  });
});
