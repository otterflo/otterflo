import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, LayoutError, parseLayout, serializeLayout } from "../layout.js";

describe("layout.json", () => {
  it("fills in defaults for what it leaves out", () => {
    const l = parseLayout('{ "placements": { "R1": { "x": 1, "y": 2 } } }');
    expect(l.rules).toEqual(DEFAULT_RULES);
    expect(l.placements.R1).toEqual({ x: 1, y: 2, rotation: 0, side: "top" });
    expect(l.board.layers).toBe(2);
    expect(parseLayout("").tracks).toEqual([]);
  });

  it("says what is wrong", () => {
    expect(() => parseLayout('{ "rules": { "clearence": 0.2 } }')).toThrow('unknown rule "clearence"');
    expect(() => parseLayout('{ "board": { "layers": 4 } }')).toThrow("only 2-layer boards");
    expect(() => parseLayout('{ "placements": { "R1": { "x": "1" } } }')).toThrow("placements.R1: x and y must be numbers");
    expect(() => parseLayout('{ "tracks": [{ "net": "A", "layer": "inner", "points": [[0,0],[1,1]] }] }')).toThrow('tracks[0].layer: "top" or "bottom"');
    expect(() => parseLayout("[1]")).toThrow(LayoutError);
  });

  it("writes text that reads back the same, keeping unknown keys", () => {
    const l = parseLayout(
      JSON.stringify({
        board: { outline: [[0, 0], [10, 0], [10, 5], [0, 5]], thickness: 1.2 },
        rules: { clearance: 0.15, netWidths: { GND: 0.5 } },
        placements: { R10: { x: 1.23456, y: 2, rotation: 90 }, R2: { x: 3, y: 4, side: "bottom" } },
        tracks: [{ net: "GND", layer: "top", points: [[0, 0], [1, 1], [2, 1]] }],
        vias: [{ net: "GND", x: 1, y: 1 }],
        zones: [{ net: "GND", layer: "bottom", outline: "board" }],
        notes: "hand placed",
      }),
    );
    const text = serializeLayout(l);
    expect(text).toContain('"points": [[0, 0], [1, 1], [2, 1]]');
    expect(text.indexOf('"R2"')).toBeLessThan(text.indexOf('"R10"'));
    expect(text).toContain('"x": 1.235');
    const back = parseLayout(text);
    expect(back.notes).toBe("hand placed");
    expect(back.placements.R2!.side).toBe("bottom");
    expect(back.rules.netWidths).toEqual({ GND: 0.5 });
    expect(back.tracks[0]!.points).toEqual([[0, 0], [1, 1], [2, 1]]);
    expect(serializeLayout(back)).toBe(text);
  });
});
