import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Board, Layout } from "../types.js";

// The CLI's side of the outputs seam, with the outputs stood in for.
const calls: { route: Layout[] } = { route: [] };
vi.mock("../outputs.js", () => ({
  route: (_board: Board, layout: Layout) => {
    calls.route.push(layout);
    return {
      layout: { ...layout, tracks: [...layout.tracks, { net: "OUT", layer: "top", points: [[1, 1], [2, 1]] }] },
      routed: 1,
      failed: [{ net: "GND", from: "U1.GND", to: "C1.2" }],
      ms: 1200,
      timedOut: false,
    };
  },
  exportFab: () => ({ files: { "board-F_Cu.gbr": new TextEncoder().encode("G04 test*\nM02*\n"), "bom.csv": new TextEncoder().encode("ref\n") } }),
  layoutSchematic: () => ({ width: 10, height: 10, symbols: [], wires: [], labels: [] }),
  renderBoard: () => new Uint8Array([137, 80, 78, 71]),
  renderPreview: () => ({ png: new Uint8Array([137, 80, 78, 71]), width: 640, height: 400 }),
  renderSchematic: () => new Uint8Array([137, 80, 78, 71]),
}));

const { main } = await import("../cli.js");
const { samples } = await import("../samples.js");

function folderWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "otterflo-pcb-test-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

function capture() {
  const out: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  return out;
}

afterEach(() => {
  vi.restoreAllMocks();
  calls.route = [];
});

describe("otterflo-pcb's outputs", () => {
  it("writes the routes into layout.json and says what it couldn't route", async () => {
    const dir = folderWith(samples.blinker.files);
    const out = capture();
    await main(["build", dir, "--route"]);
    const layout = JSON.parse(readFileSync(join(dir, "layout.json"), "utf8"));
    expect(layout.tracks).toEqual([{ net: "OUT", layer: "top", points: [[1, 1], [2, 1]] }]);
    expect(out).toContain("route: 1 connection routed in 1.2s; layout.json updated");
    expect(out).toContain("route: couldn't route GND U1.GND to C1.2");
    expect(out[0]).toMatch(/, 1 tracks, 0 vias$/);
  });

  it("removes unlocked routes first with --reroute", async () => {
    const layout = JSON.parse(samples.blinker.files["layout.json"]!);
    layout.tracks = [
      { net: "THR", layer: "top", points: [[5, 5], [6, 5]] },
      { net: "DIS", layer: "top", points: [[5, 6], [6, 6]], locked: true },
    ];
    const dir = folderWith({ ...samples.blinker.files, "layout.json": JSON.stringify(layout) });
    capture();
    await main(["build", dir, "--reroute"]);
    expect(calls.route[0]!.tracks.map((t) => t.net)).toEqual(["DIS"]);
  });

  it("writes renders to --out and fab files into the design's fab folder", async () => {
    const dir = folderWith(samples.blinker.files);
    const outDir = mkdtempSync(join(tmpdir(), "otterflo-pcb-out-"));
    const out = capture();
    await main(["build", dir, "--render", "board,schematic", "--out", outDir, "--export", "fab"]);
    expect(existsSync(join(outDir, "board.png"))).toBe(true);
    expect(existsSync(join(outDir, "schematic.png"))).toBe(true);
    expect(readFileSync(join(dir, "fab", "bom.csv"), "utf8")).toBe("ref\n");
    expect(out.some((l) => l.startsWith("renders: ") && l.includes("board.png"))).toBe(true);
    expect(out).toContain(`fab: 2 files in ${join(dir, "fab")}`);
    expect(out).toContain("fab: the board has errors: fix them before ordering");
  });
});
