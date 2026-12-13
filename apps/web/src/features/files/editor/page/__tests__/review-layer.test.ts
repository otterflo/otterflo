import { describe, expect, it } from "vitest";
import { changeMeta, passageCount, rowCorners, suggestedBy, tilePlace, tintBox, unionBox } from "../review-layer";

const review = (createdAt: string | null, name = "Otterflo") =>
  ({
    changes: {
      agent: { id: "otterflo", name },
      versions: createdAt ? [{ createdAt }] : [],
    },
  }) as never;

describe("the review layer's words", () => {
  it("names the agent and when it changed the file", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    expect(changeMeta(review("2026-12-08T11:59:50Z"), now)).toBe("Otterflo · just now");
    expect(changeMeta(review("2026-12-08T11:56:00Z"), now)).toBe("Otterflo · 4 min ago");
    expect(changeMeta(review(null), now)).toBe("Otterflo");
  });

  it("tells anyone else whose suggestion it is", () => {
    expect(suggestedBy(review(null))).toBe("Suggested by Otterflo");
    expect(suggestedBy(review(null, "Claude Code"))).toBe("Suggested by Claude Code");
  });

  it("counts the passages from one", () => {
    expect(passageCount(0, 3)).toBe("1 of 3");
    expect(passageCount(2, 3)).toBe("3 of 3");
  });
});

describe("the review layer's geometry", () => {
  const paragraph = { top: 100, left: 72, right: 792, bottom: 152 };

  it("joins a passage's blocks into one box", () => {
    expect(unionBox([paragraph, { top: 160, left: 72, right: 600, bottom: 186 }])).toEqual({ top: 100, left: 72, right: 792, bottom: 186 });
    expect(unionBox([])).toBeNull();
  });

  it("tints 5px around the text, and a table row inside its cells", () => {
    expect(tintBox(paragraph, false)).toEqual({ top: 95, left: 67, right: 797, bottom: 157 });
    expect(tintBox(paragraph, true)).toEqual(paragraph);
  });

  it("puts the face 30px left of the text, centered on the first line", () => {
    expect(tilePlace(paragraph, 26)).toEqual({ top: 103, left: 42 });
    expect(tilePlace({ ...paragraph, top: 40 }, 32)).toEqual({ top: 46, left: 42 });
  });

  it("rounds a row's tint only at the table's own corners", () => {
    expect(rowCorners(false, true)).toEqual({ borderRadius: "0px 0px 7px 7px" });
    expect(rowCorners(true, false)).toEqual({ borderRadius: "7px 7px 0px 0px" });
    expect(rowCorners(false, false)).toEqual({ borderRadius: "0px 0px 0px 0px" });
  });
});
