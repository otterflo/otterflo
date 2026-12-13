import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { main } from "../cli.js";
import { readPng } from "../render/__tests__/png-reader.js";
import { ops } from "../runtime.js";
import { samples } from "../samples.js";

/** A board with no errors: one mounting hole. */
const CLEAN = {
  "circuit.js": `export default function circuit({ pcb }) {\n  console.log("hello");\n  pcb.part({ ref: "H1", footprint: "MountingHole_M3" });\n}\n`,
  "layout.json": JSON.stringify({ board: { outline: { width: 10, height: 10 } }, placements: { H1: { x: 5, y: 5 } } }),
};

function folderWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "otterflo-pcb-test-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

function capture() {
  const out: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  vi.spyOn(process.stdout, "write").mockImplementation((s: string | Uint8Array) => (out.push(String(s)), true));
  return out;
}

afterEach(() => vi.restoreAllMocks());

describe("otterflo-pcb", () => {
  it("prints stats and every check, and exits 1 on errors", async () => {
    const dir = folderWith(samples.blinker.files);
    const out = capture();
    expect(await main(["build", dir])).toBe(1);
    expect(out[0]).toMatch(/: 9 parts \(9 placed\), 7 nets, 0 of 17 connections routed \(0%\), board 32\.00 × 22\.00mm/);
    expect(out).toContain("checks: 17 errors, 0 warnings");
    expect(out.some((l) => /^error drc\.unrouted \(\d+\.\d\d, \d+\.\d\d\): Unrouted: /.test(l))).toBe(true);
  });

  it("exits 0 on a clean board", async () => {
    const dir = folderWith(CLEAN);
    const out = capture();
    expect(await main(["build", dir])).toBe(0);
    expect(out[0]).toBe("log: hello");
    expect(out).toContain("checks: 0 errors, 0 warnings");
  });

  it("prints a build error with its file and line", async () => {
    const out = capture();
    expect(await main(["build", folderWith(samples.broken.files)])).toBe(1);
    expect(out.at(-1)).toMatch(/^error circuit\.js:7:\d+: R1 has no pin "3"\. Its pins: 1, 2/);
  });

  it("prints JSON with --json", async () => {
    const out = capture();
    expect(await main(["build", folderWith(samples.sensor.files), "--json"])).toBe(1);
    const json = JSON.parse(out.join("\n"));
    expect(json.ok).toBe(true);
    expect(json.stats.parts).toBe(21);
    expect(json.checks.length).toBeGreaterThan(0);
  });

  it("refuses unknown options and views with exit 2", async () => {
    capture();
    expect(await main(["build", "x", "--fast"])).toBe(2);
    expect(await main(["build", "x", "--render", "iso"])).toBe(2);
    expect(await main(["build", "x", "--export", "stl"])).toBe(2);
    expect(await main(["build", "/nonexistent/folder"])).toBe(2);
    expect(await main(["build", folderWith({ "design.json": '{ "kind": "cad" }', "circuit.js": "" })])).toBe(2);
  });

  it("lists footprints and has help", async () => {
    const out = capture();
    expect(await main(["footprints"])).toBe(0);
    expect(out.join("\n")).toContain("QFN-<pins>");
    expect(await main(["--help"])).toBe(0);
    expect(out.join("\n")).toContain("Full reference:");
    expect(out.join("\n")).toContain("--no-preview");
  });

  it("leaves layout.json alone without --route", async () => {
    const dir = folderWith(samples.blinker.files);
    capture();
    await main(["build", dir]);
    expect(readFileSync(join(dir, "layout.json"), "utf8")).toBe(samples.blinker.files["layout.json"]);
  });

  it("writes preview.png after a build with no errors: the runtime's picture of the board", async () => {
    const dir = folderWith(CLEAN);
    const out = capture();
    expect(await main(["build", dir])).toBe(0);
    const file = join(dir, "preview.png");
    expect(out).toContain(`preview: ${file}`);
    const png = readFileSync(file);
    expect(readPng(png)).toMatchObject({ width: 640, height: 400, channels: 4 });
    expect(Buffer.compare(png, Buffer.from(ops.preview({ files: CLEAN }).png))).toBe(0);
  });

  it("draws the routed board after --route", async () => {
    const dir = folderWith(samples.blinker.files);
    capture();
    expect(await main(["build", dir, "--route"])).toBe(0);
    const routed = { ...samples.blinker.files, "layout.json": readFileSync(join(dir, "layout.json"), "utf8") };
    const png = readFileSync(join(dir, "preview.png"));
    expect(Buffer.compare(png, Buffer.from(ops.preview({ files: routed }).png))).toBe(0);
    expect(Buffer.compare(png, Buffer.from(ops.preview({ files: samples.blinker.files }).png))).not.toBe(0);
  });

  it("skips preview.png with --no-preview", async () => {
    const dir = folderWith(CLEAN);
    const out = capture();
    expect(await main(["build", dir, "--no-preview"])).toBe(0);
    expect(existsSync(join(dir, "preview.png"))).toBe(false);
    expect(out.some((l) => l.startsWith("preview:"))).toBe(false);
  });

  it("redraws preview.png for a board that builds with errors: the board as it stands", async () => {
    const dir = folderWith({ ...samples.blinker.files, "preview.png": "the last picture" });
    const out = capture();
    expect(await main(["build", dir])).toBe(1);
    const png = readFileSync(join(dir, "preview.png"));
    expect(Buffer.compare(png, Buffer.from(ops.preview({ files: samples.blinker.files }).png))).toBe(0);
    expect(out).toContain(`preview: ${join(dir, "preview.png")}`);
    vi.restoreAllMocks();
  });

  it("leaves preview.png alone when the circuit doesn't build", async () => {
    const dir = folderWith({ ...samples.broken.files, "preview.png": "the last good picture" });
    const out = capture();
    expect(await main(["build", dir])).toBe(1);
    expect(readFileSync(join(dir, "preview.png"), "utf8")).toBe("the last good picture");
    expect(out.some((l) => l.startsWith("preview:"))).toBe(false);
    vi.restoreAllMocks();
  });

  it("puts preview.png's path in --json", async () => {
    const dir = folderWith(CLEAN);
    const out = capture();
    expect(await main(["build", dir, "--json"])).toBe(0);
    expect(JSON.parse(out.join("\n")).preview).toBe(join(dir, "preview.png"));
  });
});
