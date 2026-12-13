import { build, samples } from "@otterflo/pcb";
import { describe, expect, it } from "vitest";
import { addTrack } from "../edits";
import { copperAt, padAt, partAt, trackAt } from "../hit";

describe("what's under the pointer", () => {
  const board = build(samples.blinker.files).board;

  it("finds a part by its courtyard, the smaller one first", () => {
    const u1 = board.parts.find((p) => p.ref === "U1")!;
    expect(partAt(board, [u1.x, u1.y])?.ref).toBe("U1");
    expect(partAt(board, [-20, -20])).toBeNull();
    // Hidden sides can't be picked.
    expect(partAt(board, [u1.x, u1.y], { top: false, bottom: true })).toBeNull();
  });

  it("finds pads, and the copper a track can start from", () => {
    const pad = board.pads.find((p) => p.ref === "R3" && p.number === "1")!;
    expect(padAt(board, [pad.x, pad.y])?.ref).toBe("R3");
    expect(copperAt(board, [pad.x, pad.y], 0.1, "top")).toEqual({ net: pad.net, at: [pad.x, pad.y] });
  });

  it("finds a track within a few pixels", () => {
    const text = addTrack(samples.blinker.files["layout.json"], { net: "LED", layer: "top", points: [[5, 5], [10, 5]] })!;
    const routed = build({ ...samples.blinker.files, "layout.json": text }).board;
    expect(trackAt(routed, [7, 5.2], 0.1)?.net).toBe("LED");
    expect(trackAt(routed, [7, 6], 0.1)).toBeNull();
    expect(trackAt(routed, [7, 5.2], 0.1, { top: false, bottom: true })).toBeNull();
  });
});
