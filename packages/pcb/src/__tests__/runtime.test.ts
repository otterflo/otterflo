import { describe, expect, it } from "vitest";
import { readPng } from "../render/__tests__/png-reader.js";
import { ops, PcbBuildError } from "../runtime.js";
import { samples } from "../samples.js";
import { starterFiles } from "../starter.js";

describe("the runtime's ops", () => {
  it("evaluates a design's files into a board", () => {
    const r = ops.evaluate({ files: samples.sensor.files });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.stats).toMatchObject({ parts: 21, placed: 21, nets: 9 });
    expect(r.board.pads.length).toBe(60);
    expect(r.checks.filter((c) => c.id !== "drc.unrouted")).toEqual([]);
    // Plain data: it crosses postMessage.
    expect(JSON.parse(JSON.stringify(r)).stats).toEqual(r.stats);
  });

  it("returns build errors from evaluate, and throws them from route and export", () => {
    const r = ops.evaluate({ files: samples.broken.files });
    expect(r).toMatchObject({ ok: false, error: { file: "circuit.js", line: 7 } });
    expect(() => ops.route({ files: samples.broken.files })).toThrow(PcbBuildError);
    expect(() => ops.export({ files: samples.broken.files, format: "fab" })).toThrow(/circuit\.js:7/);
    expect(() => ops.export({ files: samples.blinker.files, format: "stl" as never })).toThrow('PCBs export "fab"');
  });

  it("asks for files", () => {
    expect(() => ops.evaluate({} as never)).toThrow("Pass { files");
    expect(() => ops.preview({} as never)).toThrow("Pass { files");
  });

  it("draws preview.png: the board, transparent around it", () => {
    const out = ops.preview({ files: samples.blinker.files });
    expect(Object.keys(out).sort()).toEqual(["height", "png", "width"]);
    expect([out.width, out.height]).toEqual([640, 400]);
    const img = readPng(out.png);
    expect(img).toMatchObject({ width: 640, height: 400, channels: 4 });
    const alpha = (x: number, y: number) => img.pixels[(y * img.width + x) * 4 + 3];
    expect([alpha(0, 0), alpha(639, 0), alpha(0, 399), alpha(639, 399)]).toEqual([0, 0, 0, 0]);
    expect(alpha(320, 200)).toBe(255);
    // The bytes are the PNG and nothing else, and they cross postMessage.
    expect(out.png.byteOffset).toBe(0);
    expect(out.png.buffer.byteLength).toBe(out.png.length);
    expect(structuredClone(out)).toEqual(out);
  });

  it("draws the preview at the size asked for, checked before the circuit runs", () => {
    const small = ops.preview({ files: samples.sensor.files, width: 320, height: 200 });
    expect(readPng(small.png)).toMatchObject({ width: 320, height: 200, channels: 4 });
    const logs: unknown[][] = [];
    const files = { ...samples.blinker.files, "circuit.js": samples.blinker.files["circuit.js"]!.replace("{ pcb, params }) {", '{ pcb, params }) {\n  console.log("ran");') };
    expect(ops.preview({ files }, { log: (...a) => void logs.push(a), assets: {} }).width).toBe(640);
    expect(logs).toEqual([["ran"]]);
    expect(() => ops.preview({ files, width: 0 }, { log: (...a) => void logs.push(a), assets: {} })).toThrow("preview: width must be a whole number of pixels from 1 to 2048, got 0");
    expect(logs).toHaveLength(1);
  });

  it("throws the build error evaluate returns when the circuit doesn't build, as route and export do", () => {
    const brokenLayout = { ...samples.blinker.files, "layout.json": '{ "board": {\n  "outline": [[0, 0], [10, 0]],\n' };
    for (const files of [samples.broken.files, brokenLayout]) {
      const evaluated = ops.evaluate({ files });
      expect(evaluated.ok).toBe(false);
      if (evaluated.ok) continue;
      let thrown: unknown;
      try {
        ops.preview({ files });
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toBeInstanceOf(PcbBuildError);
      expect((thrown as PcbBuildError).error).toEqual(evaluated.error);
    }
    expect(() => ops.preview({ files: samples.broken.files })).toThrow(/^circuit\.js:7: R1 has no pin "3"/);
  });
});

describe("the starter", () => {
  it("is a placed 555 blinker with no problems but its routes", () => {
    const files = starterFiles("Night light");
    expect(Object.keys(files).sort()).toEqual(["circuit.js", "design.json", "layout.json"]);
    expect(JSON.parse(files["design.json"]!)).toEqual({ kind: "pcb", units: "mm" });
    expect(files["circuit.js"]).toMatch(/^\/\/ Night light: a 555 timer/);
    const r = ops.evaluate({ files });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.stats).toMatchObject({ parts: 9, placed: 9 });
    expect(r.checks.filter((c) => c.id !== "drc.unrouted")).toEqual([]);
    expect(r.netlist.parts.find((p) => p.ref === "U1")!.mpn).toBe("NE555DR");
  });
});
