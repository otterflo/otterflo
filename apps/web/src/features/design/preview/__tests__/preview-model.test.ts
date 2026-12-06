import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { BANNER_ROOM, COVER_GAP, coverLayout, coverSize, LABEL_ROOM, lastDesignChange, MAX_COVERS, PLATE_PADDING } from "../preview-model";

/* What a design's preview in Files shows (contracts/design.md, "Where a design opens"). */

const post = (id: string) => ({ id, width: 1080, height: 1080 });
const story = (id: string) => ({ id, width: 1080, height: 1920 });
const PLATE = { width: 880, height: 440 };

describe("the covers on the plate", () => {
  it("draws the first six artboards in the design's order and counts the rest", () => {
    const artboards = Array.from({ length: 8 }, (_, index) => post(`a${index}`));
    const layout = coverLayout(artboards, PLATE);
    expect(layout.covers.map((cover) => cover.id)).toEqual(["a0", "a1", "a2", "a3", "a4", "a5"]);
    expect(layout.covers).toHaveLength(MAX_COVERS);
    expect(layout.more).toBe(2);
    expect(coverLayout(artboards.slice(0, 3), PLATE).more).toBe(0);
  });

  it("draws every cover at one scale, so a story stands taller than a post", () => {
    const layout = coverLayout([post("post"), story("story")], PLATE);
    const [postCover, storyCover] = layout.covers;
    expect(layout.scale).toBeGreaterThan(0);
    expect(Math.abs(postCover!.width - 1080 * layout.scale)).toBeLessThanOrEqual(1);
    expect(Math.abs(storyCover!.height - 1920 * layout.scale)).toBeLessThanOrEqual(1);
    expect(storyCover!.height).toBeGreaterThan(postCover!.height);
  });

  it("keeps the covers inside the plate's padding, below their labels' room", () => {
    const layout = coverLayout([post("a"), story("b"), { id: "c", width: 1200, height: 627 }], PLATE);
    for (const cover of layout.covers) {
      expect(cover.x).toBeGreaterThanOrEqual(PLATE_PADDING);
      expect(cover.y).toBeGreaterThanOrEqual(PLATE_PADDING + LABEL_ROOM);
      expect(cover.x + cover.width).toBeLessThanOrEqual(PLATE.width - PLATE_PADDING + 1);
      expect(cover.y + cover.height).toBeLessThanOrEqual(PLATE.height - PLATE_PADDING + 1);
    }
    // Side by side, a gap apart: room for a label between a cover and the next below it.
    const [first, second] = coverLayout([post("a"), post("b")], PLATE).covers;
    expect(second!.x - (first!.x + first!.width)).toBeGreaterThanOrEqual(COVER_GAP - 1);
  });

  it("makes room for the agent banner while an agent works", () => {
    const plain = coverLayout([post("a")], PLATE);
    const working = coverLayout([post("a")], PLATE, { banner: true });
    expect(working.covers[0]!.y).toBeGreaterThanOrEqual(PLATE_PADDING + LABEL_ROOM + BANNER_ROOM);
    expect(working.scale).toBeLessThan(plain.scale);
  });

  it("draws nothing until the plate has room, or when there is nothing to draw", () => {
    expect(coverLayout([post("a")], { width: 0, height: 0 })).toEqual({ covers: [], scale: 0, more: 0 });
    expect(coverLayout([], PLATE)).toEqual({ covers: [], scale: 0, more: 0 });
  });

  it("sizes a cover by its artboard, else by what was drawn, else as a square post", () => {
    expect(coverSize({ width: 1080, height: 1350 }, null)).toEqual({ width: 1080, height: 1350 });
    // A height that hugs its content: what the canvas drew.
    expect(coverSize({ width: 600, height: null }, { width: 600, height: 842 })).toEqual({ width: 600, height: 842 });
    expect(coverSize({ width: 600, height: null }, null)).toEqual({ width: 600, height: 600 });
    expect(coverSize({ width: null, height: null }, null)).toEqual({ width: 1080, height: 1080 });
  });
});

describe("who changed the design last", () => {
  const alex = { userId: "u_alex", name: "Alex Morgan", agent: null };
  const sam = { userId: "u_sam", name: "Sam Taylor", agent: null };
  const claude = { userId: "u_alex", name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" } };
  const otterflo = { userId: "otterflo", name: "Otterflo", agent: null };
  const tree = loadTree(
    emptyTree,
    fullTree([
      node({ id: "m", name: "Marketing", kind: "folder" }),
      node({ id: "p", name: "Social posts", kind: "folder", parentId: "m", rootId: "m", updatedAt: "2026-12-01T09:00:00.000Z", updatedBy: alex }),
      node({ id: "pm", name: "design.json", parentId: "p", rootId: "m", updatedAt: "2026-12-02T09:00:00.000Z", updatedBy: alex }),
      node({ id: "pab", name: "artboards", kind: "folder", parentId: "p", rootId: "m", updatedAt: "2026-12-01T09:00:00.000Z", updatedBy: alex }),
      node({ id: "pa1", name: "instagram-post.html", parentId: "pab", rootId: "m", updatedAt: "2026-12-05T10:00:00.000Z", updatedBy: claude }),
      node({ id: "pa2", name: "story.html", parentId: "pab", rootId: "m", updatedAt: "2026-12-04T10:00:00.000Z", updatedBy: sam }),
      // Otterflo rewrites index.html after every change: never anyone's change of their own.
      node({ id: "pi", name: "index.html", parentId: "p", rootId: "m", updatedAt: "2026-12-05T10:00:02.000Z", updatedBy: otterflo }),
      node({ id: "other", name: "brief.md", parentId: "m", rootId: "m", updatedAt: "2026-12-06T09:00:00.000Z", updatedBy: sam }),
    ]),
  );

  it("is the newest change inside it, never its index.html, never a file beside it", () => {
    expect(lastDesignChange(tree, "p")).toEqual({ at: "2026-12-05T10:00:00.000Z", by: claude });
  });

  it("counts the design folder's own change (a rename), and an index.html deeper inside", () => {
    const renamed = loadTree(tree, { cursor: "11", full: false, nodes: [{ ...tree.nodes.get("p")!, name: "Spring posts", updatedAt: "2026-12-06T08:00:00.000Z", updatedBy: sam }], removed: [] });
    expect(lastDesignChange(renamed, "p")).toEqual({ at: "2026-12-06T08:00:00.000Z", by: sam });
    const nested = loadTree(tree, {
      cursor: "12",
      full: false,
      nodes: [node({ id: "deep", name: "index.html", parentId: "pab", rootId: "m", updatedAt: "2026-12-06T07:00:00.000Z", updatedBy: alex })],
      removed: [],
    });
    expect(lastDesignChange(nested, "p")).toEqual({ at: "2026-12-06T07:00:00.000Z", by: alex });
  });

  it("knows nothing of a design the tree doesn't have", () => {
    expect(lastDesignChange(tree, "missing")).toBeNull();
  });
});
