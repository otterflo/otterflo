import { describe, expect, it } from "vitest";
import { barsOf } from "../changed-bars";

describe("the bars beside what changed last", () => {
  it("are one for each changed block, as high as it", () => {
    expect(barsOf([{ hunk: 0, top: 80, bottom: 106 }, { hunk: 1, top: 240, bottom: 292.4 }])).toEqual([{ top: 80, height: 26 }, { top: 240, height: 52 }]);
    // Two paragraphs of one change.
    expect(barsOf([{ hunk: 0, top: 80, bottom: 106 }, { hunk: 0, top: 118, bottom: 144 }])).toHaveLength(2);
  });

  it("are one where a change goes on from line to line of a list or a table", () => {
    expect(barsOf([{ hunk: 0, top: 80, bottom: 106 }, { hunk: 0, top: 110, bottom: 136 }, { hunk: 0, top: 136, bottom: 170 }])).toEqual([{ top: 80, height: 90 }]);
    // The next line is another change's.
    expect(barsOf([{ hunk: 0, top: 80, bottom: 106 }, { hunk: 1, top: 106, bottom: 132 }])).toHaveLength(2);
  });

  it("stand in the page's order, and one inside another adds nothing", () => {
    expect(barsOf([{ hunk: 1, top: 300, bottom: 326 }, { hunk: 0, top: 80, bottom: 160 }, { hunk: 0, top: 90, bottom: 110 }])).toEqual([{ top: 80, height: 80 }, { top: 300, height: 26 }]);
    expect(barsOf([])).toEqual([]);
  });
});
