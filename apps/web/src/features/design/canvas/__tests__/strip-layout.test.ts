import { describe, expect, it } from "vitest";
import { grounds, smallSize } from "../strip-layout";

describe("a small artboard in the strip", () => {
  it("is as high as the others, whatever its shape", () => {
    expect(smallSize({ width: 360, height: 720 })).toEqual({ scale: 86 / 720, width: 43, height: 86 });
    expect(smallSize({ width: 1080, height: 1080 })).toMatchObject({ width: 86, height: 86 });
    expect(smallSize({ width: 1200, height: 900 })).toMatchObject({ width: 115, height: 86 });
  });

  it("never gets wider than the strip has room for: a banner is lower", () => {
    expect(smallSize({ width: 1600, height: 900 })).toMatchObject({ width: 152, height: 86 });
    expect(smallSize({ width: 728, height: 90 })).toMatchObject({ width: 152, height: 19 });
    expect(smallSize({ width: 20_000, height: 10 })).toMatchObject({ width: 152, height: 1 });
  });

  it("never gets too narrow to press: a long page shows its top", () => {
    const page = smallSize({ width: 1440, height: 9000 });
    expect(page).toMatchObject({ width: 34, height: 86 });
    expect(9000 * page.scale).toBeGreaterThan(86);
  });

  it("has a size for an artboard that has none yet", () => {
    expect(smallSize({ width: 0, height: 0 }).width).toBeGreaterThan(0);
  });
});

describe("the ground under the ones in view", () => {
  const phones = [43, 43, 43, 43];

  it("is one for neighbors", () => {
    expect(grounds(phones, [false, false, true, true])).toEqual([{ left: 110, width: 110 }]);
    expect(grounds(phones, [true, true, true, true])).toEqual([{ left: 0, width: 220 }]);
    expect(grounds(phones, [false, true, false, false])).toEqual([{ left: 55, width: 55 }]);
  });

  it("is one for each row of neighbors, and none for nothing", () => {
    expect(grounds(phones, [true, false, true, true])).toEqual([
      { left: 0, width: 55 },
      { left: 110, width: 110 },
    ]);
    expect(grounds(phones, [false, false, false, false])).toEqual([]);
    expect(grounds([], [])).toEqual([]);
  });

  it("follows their widths", () => {
    expect(grounds([152, 34, 86], [false, true, true])).toEqual([{ left: 164, width: 144 }]);
  });
});
