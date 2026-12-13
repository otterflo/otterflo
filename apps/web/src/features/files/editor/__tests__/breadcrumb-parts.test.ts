import { describe, expect, it } from "vitest";
import { breadcrumbParts, MIN_NAME_WIDTH, trailFold } from "../file-bar";

describe("a breadcrumb in a narrow pane", () => {
  const chain = ["Fernway", "Projects", "Spring launch", "docs"];

  it("shows every folder while the trail fits", () => {
    expect(breadcrumbParts(chain, "none")).toEqual({ first: chain, hidden: [], last: [] });
  });

  it("folds the middle folders into … and keeps the team folder and the last folder", () => {
    expect(breadcrumbParts(chain, "middle")).toEqual({ first: ["Fernway"], hidden: ["Projects", "Spring launch"], last: ["docs"] });
    expect(breadcrumbParts(["Fernway", "Projects", "docs"], "middle")).toEqual({ first: ["Fernway"], hidden: ["Projects"], last: ["docs"] });
  });

  it("has nothing to fold in the middle with two folders or fewer", () => {
    expect(breadcrumbParts(["Fernway", "docs"], "middle")).toEqual({ first: ["Fernway", "docs"], hidden: [], last: [] });
    expect(breadcrumbParts([], "middle")).toEqual({ first: [], hidden: [], last: [] });
  });

  it("folds the last folder too only at the last step, keeping the team folder", () => {
    expect(breadcrumbParts(chain, "all")).toEqual({ first: ["Fernway"], hidden: ["Projects", "Spring launch", "docs"], last: [] });
    expect(breadcrumbParts(["Fernway", "docs"], "all")).toEqual({ first: ["Fernway"], hidden: ["docs"], last: [] });
    expect(breadcrumbParts(["Fernway"], "all")).toEqual({ first: ["Fernway"], hidden: [], last: [] });
  });
});

describe("the name gives way before the folders (First Light, \"File header (unified)\")", () => {
  // "Coppervale › Projects › Onboarding guide › Tasks › COPV-18 Write the “Switching from spreadsheets” section"
  const widths = { full: 760, folded: 600, name: 420 };

  it("keeps every folder while the whole trail fits", () => {
    expect(trailFold({ available: 800, ...widths })).toBe("none");
    expect(trailFold({ available: 760, ...widths })).toBe("none");
  });

  it("folds the middle folders first, then lets the name truncate while the team folder and the last folder stay", () => {
    expect(trailFold({ available: 700, ...widths })).toBe("middle");
    // 600 - 420 = 180 for the folders and marks: the name may go down to its minimum before anything else folds.
    expect(trailFold({ available: 180 + MIN_NAME_WIDTH, ...widths })).toBe("middle");
  });

  it("folds the last folder only once the name would have less than its minimum", () => {
    expect(trailFold({ available: 180 + MIN_NAME_WIDTH - 1, ...widths })).toBe("all");
    expect(trailFold({ available: 200, ...widths })).toBe("all");
  });

  it("never truncates a short name to fold fewer folders: a name under the minimum keeps its own width", () => {
    const short = { full: 420, folded: 330, name: 90 };
    expect(trailFold({ available: 330, ...short })).toBe("middle");
    expect(trailFold({ available: 329, ...short })).toBe("all");
  });
});
