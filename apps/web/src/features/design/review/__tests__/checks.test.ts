import { describe, expect, it } from "vitest";
import { beforeYouApprove, canReview, changesComment, designPathOf, reviewerOf, type DesignChecks } from "../checks";

const clean: DesignChecks = {
  brand: { warnings: [], byArtboard: {} },
  sizes: { ok: 3, total: 3, mismatches: [] },
  comments: { open: 2, resolved: 1 },
};

describe("beforeYouApprove", () => {
  it("writes the three rows of W109", () => {
    expect(beforeYouApprove(clean)).toEqual([
      { id: "brand", label: "On brand", detail: "0 warnings", ok: true },
      { id: "sizes", label: "Sizes match each network", detail: "3 of 3", ok: true },
      { id: "comments", label: "Open comments", detail: "2", ok: false },
    ]);
  });

  it("counts warnings sent as a list or a number", () => {
    expect(beforeYouApprove({ ...clean, brand: { warnings: [{}, {}] } })[0]).toMatchObject({ detail: "2 warnings", ok: false });
    expect(beforeYouApprove({ ...clean, brand: { warnings: 1 } })[0]).toMatchObject({ detail: "1 warning", ok: false });
  });

  it("has nothing to check without a brand kit", () => {
    expect(beforeYouApprove({ ...clean, brand: { kit: { folder: "/General/Company/brand", found: false, problem: null }, warnings: 0 } })[0]).toEqual({
      id: "brand",
      label: "On brand",
      detail: "No brand kit",
      ok: true,
    });
  });

  it("flags size mismatches and a design without presets", () => {
    expect(beforeYouApprove({ ...clean, sizes: { ok: 2, total: 3, mismatches: [] } })[1]).toMatchObject({ detail: "2 of 3", ok: false });
    expect(beforeYouApprove({ ...clean, sizes: { ok: 0, total: 0, mismatches: [] } })[1]).toMatchObject({ detail: "No presets", ok: true });
  });

  it("is happy with no open comments", () => {
    expect(beforeYouApprove({ ...clean, comments: { open: 0, resolved: 4 } })[2]).toMatchObject({ detail: "0", ok: true });
  });
});

describe("reviewerOf", () => {
  it("reads the front matter's user:<id>", () => {
    expect(reviewerOf({ reviewer: "user:u1" })).toEqual({ id: "u1", name: null });
  });

  it("reads a person like the assignee", () => {
    expect(reviewerOf({ reviewer: { type: "user", id: "u1", name: "Alex Morgan" } })).toEqual({ id: "u1", name: "Alex Morgan" });
  });

  it("answers null for none or something else", () => {
    expect(reviewerOf({})).toBeNull();
    expect(reviewerOf({ reviewer: null })).toBeNull();
    expect(reviewerOf({ reviewer: "agent:otterflo" })).toBeNull();
  });
});

describe("designPathOf", () => {
  it("takes a design folder's path, plain or legacy", () => {
    expect(designPathOf({ design: "/Marketing/Spring launch/Social posts" })).toBe("/Marketing/Spring launch/Social posts");
    expect(designPathOf({ design: "/Marketing/Spring launch/social-posts.design" })).toBe("/Marketing/Spring launch/social-posts.design");
    expect(designPathOf({ design: " /Marketing//posts.DESIGN/ " })).toBe("/Marketing/posts.DESIGN");
  });

  it("ignores anything else", () => {
    expect(designPathOf({ design: "/Marketing" })).toBeNull();
    expect(designPathOf({ design: "/Marketing/../Sales/deck" })).toBeNull();
    expect(designPathOf({ design: "" })).toBeNull();
    expect(designPathOf({ design: null })).toBeNull();
    expect(designPathOf({})).toBeNull();
  });
});

describe("canReview", () => {
  it("shows the buttons to the reviewer only", () => {
    expect(canReview({ reviewerId: "u1", me: "u1", canEdit: true, status: "in_review" })).toBe(true);
    expect(canReview({ reviewerId: "u1", me: "u2", canEdit: true, status: "in_review" })).toBe(false);
  });

  it("shows them to anyone who can edit when there's no reviewer", () => {
    expect(canReview({ reviewerId: null, me: "u2", canEdit: true, status: "in_review" })).toBe(true);
    expect(canReview({ reviewerId: null, me: "u2", canEdit: false, status: "in_review" })).toBe(false);
  });

  it("hides them once the task is done or canceled", () => {
    expect(canReview({ reviewerId: "u1", me: "u1", canEdit: true, status: "done" })).toBe(false);
    expect(canReview({ reviewerId: null, me: "u1", canEdit: true, status: "canceled" })).toBe(false);
  });
});

describe("changesComment", () => {
  it("writes the task comment", () => {
    expect(changesComment("  Make the date bigger. ")).toBe("Changes requested: Make the date bigger.");
    expect(changesComment("")).toBe("Changes requested.");
  });
});
