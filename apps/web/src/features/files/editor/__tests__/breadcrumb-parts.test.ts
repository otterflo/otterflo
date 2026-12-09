import { describe, expect, it } from "vitest";
import { breadcrumbParts } from "../file-bar";

describe("a breadcrumb in a narrow pane", () => {
  const chain = ["Fernway", "Projects", "Spring launch", "docs"];

  it("shows every folder while the trail fits", () => {
    expect(breadcrumbParts(chain, true)).toEqual({ first: chain, hidden: [], last: [] });
  });

  it("folds the middle folders into … and keeps the team folder and the last folder", () => {
    expect(breadcrumbParts(chain, false)).toEqual({ first: ["Fernway"], hidden: ["Projects", "Spring launch"], last: ["docs"] });
    expect(breadcrumbParts(["Fernway", "Projects", "docs"], false)).toEqual({ first: ["Fernway"], hidden: ["Projects"], last: ["docs"] });
  });

  it("has nothing to fold with two folders or fewer", () => {
    expect(breadcrumbParts(["Fernway", "docs"], false)).toEqual({ first: ["Fernway", "docs"], hidden: [], last: [] });
    expect(breadcrumbParts([], false)).toEqual({ first: [], hidden: [], last: [] });
  });
});
