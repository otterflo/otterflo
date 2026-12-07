import { describe, expect, it } from "vitest";
import { parseArtboard } from "@otterflo/design";
import { artboardProblem, manifestProblem } from "../problems";

describe("a design's problems", () => {
  it("reads design.json as broken only when it isn't one JSON object", () => {
    expect(manifestProblem('{"format": 1, "order": []}')).toBeNull();
    expect(manifestProblem("")).toBeNull();
    expect(manifestProblem(undefined)).toBeNull();
    expect(manifestProblem('{"format": 1, "order": [')).toBe("design.json won't read: it isn't valid JSON, so the design shows as if it had none.");
    expect(manifestProblem("[]")).toBe("design.json won't read: it must hold one JSON object, so the design shows as if it had none.");
  });

  const board = (style: string, preset = "instagram-post") =>
    parseArtboard(`<div data-artboard data-oid="k3f9x2ab" data-name="Instagram post" data-preset="${preset}" style="${style}"><p data-oid="a1b2c3" style="color: #FF00AA;">Hi</p></div>`, {
      id: "k3f9x2ab",
    });

  it("says what fails on an artboard: its size, and what the cleanup took out", () => {
    expect(artboardProblem(board("width: 1080px; height: 1080px;"), 0)).toBeNull();
    expect(artboardProblem(board("width: 1000px; height: 1080px;"), 0)).toBe("Instagram post doesn't pass its checks: not Instagram post size.");
    expect(artboardProblem(board("width: 1080px; height: 1080px;"), 2)).toBe("Instagram post doesn't pass its checks: the cleanup took out 2 parts.");
  });

  it("never counts colors or fonts outside the brand kit as a problem (the canvas doesn't mark them)", () => {
    // #FF00AA is in no kit, and the artboard is still fine.
    expect(artboardProblem(board("width: 1080px; height: 1080px; font-family: Comic Sans MS;"), 0)).toBeNull();
  });
});
