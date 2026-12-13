import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

// The router through the core's seam (src/outputs.ts): the CLI's --route and the runtime's route
// op, with this router standing in for the outputs' route until the seam re-exports it.
vi.mock("../../outputs.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../outputs.js")>()),
  route: (await import("../index.js")).route,
}));

const { main } = await import("../../cli.js");
const { ops } = await import("../../runtime.js");
const { samples } = await import("../../samples.js");
const { build } = await import("../../evaluate.js");

afterEach(() => vi.restoreAllMocks());

describe("the router through the seam", () => {
  it("otterflo-pcb build --route routes the starter and exits clean", async () => {
    const dir = mkdtempSync(join(tmpdir(), "otterflo-pcb-route-"));
    for (const [name, text] of Object.entries(samples.blinker.files)) writeFileSync(join(dir, name), text);
    const out: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
    expect(await main(["build", dir, "--route"])).toBe(0);
    expect(out.some((l) => /^route: 17 connections routed in \d+\.\ds; layout\.json updated$/.test(l))).toBe(true);
    expect(out[0]).toMatch(/17 of 17 connections routed \(100%\)/);
    const text = readFileSync(join(dir, "layout.json"), "utf8");
    expect(build({ ...samples.blinker.files, "layout.json": text }).stats.unrouted).toBe(0);
  });

  it("the runtime's route op returns the routed layout and its text", () => {
    const res = ops.route({ files: samples.sensor.files, nets: ["SDA", "SCL"] });
    expect(res.failed).toEqual([]);
    expect(res.routed).toBe(6);
    expect(new Set(res.layout.tracks.map((t) => t.net))).toEqual(new Set(["SDA", "SCL"]));
    expect(JSON.parse(res.text).tracks).toHaveLength(res.layout.tracks.length);
  });
});
