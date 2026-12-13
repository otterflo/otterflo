import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { checkLine, parseArgs, runCli } from "../cli.js";
import { pngSize } from "../render/png.js";
import { ops } from "../runtime.js";
import { SAMPLES } from "../samples.js";
import { starterFiles } from "../starter.js";

const root = mkdtempSync(join(tmpdir(), "otterflo-cad-test-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { out: (t: string) => out.push(t), err: (t: string) => err.push(t) }, out, err };
}

function folder(name: string, model: string, params?: object): string {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "design.json"), '{ "kind": "cad", "units": "mm" }\n');
  writeFileSync(join(dir, "model.js"), model);
  if (params) writeFileSync(join(dir, "params.json"), JSON.stringify(params));
  return dir;
}

describe("otterflo-cad", () => {
  it("parses the contract's flags", () => {
    const { command, options } = parseArgs(["build", "Bracket", "--json", "--render", "iso,top", "--out", "pics", "--export=stl,3mf"]);
    expect(command).toBe("build");
    expect(options).toMatchObject({ folder: "Bracket", json: true, render: ["iso", "top"], out: "pics", exports: ["stl", "3mf"] });
    expect(() => parseArgs(["build", "x", "--render", "side"])).toThrow(/Unknown view "side"/);
    expect(() => parseArgs(["build", "x", "--export", "step"])).toThrow(/Unknown export format "step"/);
    expect(parseArgs(["build", "x"]).options.preview).toBe(true);
    expect(parseArgs(["build", "x", "--no-preview"]).options.preview).toBe(false);
    expect(() => parseArgs(["build", "x", "--no-preview=yes"])).toThrow("--no-preview takes no value.");
  });

  it("writes a starter, builds it, draws it and exports it", async () => {
    const dir = join(root, "Sensor box");
    const made = capture();
    expect(await runCli(["new", dir], made.io, true)).toBe(0);
    expect(existsSync(join(dir, "params.json"))).toBe(true);

    const out = join(root, "pictures");
    const built = capture();
    const code = await runCli(["build", dir, "--render", "iso,front", "--out", out, "--export", "stl,3mf,glb", "--size", "320x240"], built.io, true);
    const text = built.out.join("\n");
    expect(code).toBe(0);
    expect(text).toMatch(/^Built Sensor box: 2 parts \(Enclosure\/Base, Enclosure\/Lid\)/);
    expect(text).toMatch(/size 86 × 54 × 26\.5 mm · volume [\d.]+ cm³ · surface [\d.,]+ cm² · [\d,]+ triangles · watertight/);
    expect(text).toContain("No problems found.");
    expect(pngSize(readFileSync(join(out, "sensor-box-iso.png")))).toEqual({ width: 320, height: 240 });
    for (const file of ["sensor-box-front.png", "sensor-box.stl", "sensor-box.3mf", "sensor-box.glb"]) expect(existsSync(join(out, file))).toBe(true);
  });

  it("exports into the model's exports/ folder without --out", async () => {
    const dir = folder("Peg", "export default ({ cad }) => cad.cylinder({ diameter: 6, height: 10 });\n");
    expect(await runCli(["build", dir, "--export", "stl"], capture().io, true)).toBe(0);
    expect(existsSync(join(dir, "exports", "peg.stl"))).toBe(true);
  });

  it("prints every check on its own line and exits 1 on an error", async () => {
    const dir = folder("Hollow", "export default ({ cad }) => cad.box({ size: 10 }).subtract(cad.box({ size: 20, center: true }));\n");
    const run = capture();
    expect(await runCli(["build", dir], run.io, true)).toBe(1);
    expect(run.out.join("\n")).toContain("error model: The model is empty");
  });

  it("warnings alone exit 0", async () => {
    const dir = folder("Pair", 'export default ({ cad }) => [{ name: "A", solid: cad.box({ size: 10 }) }, { name: "B", solid: cad.box({ size: 10 }).translate(5, 0, 0) }];\n');
    const run = capture();
    expect(await runCli(["build", dir], run.io, true)).toBe(0);
    expect(run.out.join("\n")).toMatch(/^warning B: Parts "A" and "B" overlap by 500 mm³\. \(at 2\.5, 0, 5\)$/m);
  });

  it("reports a build error with its line", async () => {
    const dir = folder("Broken", "export default function model({ cad }) {\n  return cad.box({ width: 10 });\n}\n");
    const run = capture();
    expect(await runCli(["build", dir], run.io, true)).toBe(1);
    expect(run.out.join("\n")).toBe('error model.js:2:14: box: unknown argument "width". Allowed: size, center, radius, edges.');
  });

  it("speaks JSON", async () => {
    const dir = folder("Cube", "export default ({ cad, params }) => cad.box({ size: params.size });\n", { size: { value: 12 } });
    const run = capture();
    expect(await runCli(["build", dir, "--json"], run.io, true)).toBe(0);
    const report = JSON.parse(run.out.join("\n"));
    expect(report).toMatchObject({ ok: true, name: "Cube", stats: { volume: expect.closeTo(1728, 6), watertight: true }, checks: [], parts: [{ name: "Model", triangles: 12 }] });
  });

  it("helps", async () => {
    const run = capture();
    expect(await runCli(["--help"], run.io, true)).toBe(0);
    expect(run.out.join("\n")).toMatch(/The modeling API \(every function, argument and an example\): .*README\.md/);
    expect(run.out.join("\n")).toContain("[--no-preview]");
    expect(run.out.join("\n")).toMatch(/build also redraws\s+the folder's preview\.png/);
    expect(await runCli(["build"], capture().io, true)).toBe(2);
    expect(await runCli(["build", join(root, "nothing-here")], capture().io, true)).toBe(1);
  });

  it("writes check lines for agents", () => {
    expect(checkLine({ id: "x", severity: "warning", message: "Thin.", at: { part: "Lid", point: [1.234, 0, 5] } })).toBe("warning Lid: Thin. (at 1.2, 0, 5)");
    expect(checkLine({ id: "y", severity: "error", message: "Empty." })).toBe("error model: Empty.");
  });
});

describe("otterflo-cad build and preview.png", () => {
  it("redraws preview.png after a clean build: the preview op's picture", async () => {
    const dir = join(root, "Lamp base");
    expect(await runCli(["new", dir], capture().io, true)).toBe(0);
    const run = capture();
    expect(await runCli(["build", dir], run.io, true)).toBe(0);
    const path = join(dir, "preview.png");
    expect(run.out.join("\n")).toContain(`\npreview: ${path}`);
    const written = new Uint8Array(readFileSync(path));
    expect(pngSize(written)).toEqual({ width: 640, height: 400 });
    expect(written).toEqual((await ops.preview({ files: starterFiles("Lamp base") })).png);
  });

  it("warnings alone still redraw it", async () => {
    const knob = SAMPLES.find((s) => s.id === "knob")!;
    const dir = join(root, "Knob");
    mkdirSync(dir, { recursive: true });
    for (const [file, text] of Object.entries(knob.files)) writeFileSync(join(dir, file), text);
    const run = capture();
    expect(await runCli(["build", dir], run.io, true)).toBe(0);
    expect(run.out.join("\n")).toMatch(/^warning Knob: /m);
    expect(existsSync(join(dir, "preview.png"))).toBe(true);
  });

  it("skips it with --no-preview", async () => {
    const dir = folder("Spacer", "export default ({ cad }) => cad.tube({ diameter: 8, innerDiameter: 3, height: 5 });\n");
    const run = capture();
    expect(await runCli(["build", dir, "--no-preview"], run.io, true)).toBe(0);
    expect(existsSync(join(dir, "preview.png"))).toBe(false);
    expect(run.out.join("\n")).not.toContain("preview:");
    const json = capture();
    expect(await runCli(["build", dir, "--no-preview", "--json"], json.io, true)).toBe(0);
    expect(JSON.parse(json.out.join("\n")).preview).toBeNull();
  });

  it("leaves it as it was when the build fails", async () => {
    const dir = folder("Plate", "export default ({ cad }) => cad.box({ size: [60, 40, 3] });\n");
    const path = join(dir, "preview.png");
    const before = new Uint8Array([1, 2, 3, 4]);
    const failures: [string, string, string?][] = [
      ["a syntax error", "export default function model({ cad }) {\n  const a = ;\n}\n"],
      ["a throw", "export default function model({ cad }) {\n  return cad.box({ width: 10 });\n}\n"],
      ["a bad params.json", "export default ({ cad, params }) => cad.box({ size: params.size });\n", "{ size: 10 }"],
    ];
    for (const [what, source, params] of failures) {
      writeFileSync(path, before);
      writeFileSync(join(dir, "model.js"), source);
      writeFileSync(join(dir, "params.json"), params ?? "{}");
      const run = capture();
      expect(await runCli(["build", dir], run.io, true), what).toBe(1);
      expect(run.out.join("\n"), what).toMatch(/^error (model\.js|params\.json)/);
      expect(run.out.join("\n"), what).not.toContain("preview");
      expect(new Uint8Array(readFileSync(path)), what).toEqual(before);
    }

    // Fixed: redrawn.
    writeFileSync(join(dir, "model.js"), "export default ({ cad }) => cad.box({ size: [60, 40, 3], radius: 4 });\n");
    writeFileSync(join(dir, "params.json"), "{}");
    const fixed = capture();
    expect(await runCli(["build", dir, "--json"], fixed.io, true)).toBe(0);
    expect(JSON.parse(fixed.out.join("\n")).preview).toBe(path);
    expect(pngSize(new Uint8Array(readFileSync(path)))).toEqual({ width: 640, height: 400 });
  });

  it("redraws it when the model builds with error checks: the model as it is", async () => {
    const source = 'export default ({ cad }) => [{ name: "Body", solid: cad.box({ size: [40, 30, 10] }) }, { name: "Cap", solid: cad.box({ size: 5 }).subtract(cad.box({ size: 20, center: true })) }];\n';
    const dir = folder("Half done", source);
    const path = join(dir, "preview.png");
    writeFileSync(path, new Uint8Array([1, 2, 3, 4]));
    const run = capture();
    expect(await runCli(["build", dir], run.io, true)).toBe(1);
    expect(run.out.join("\n")).toContain('error Cap: Part "Cap" is empty.');
    expect(run.out.join("\n")).toContain(`\npreview: ${path}`);
    expect(new Uint8Array(readFileSync(path))).toEqual((await ops.preview({ files: { "model.js": source } })).png);
  });

  it("leaves it as it was when the model has nothing to draw", async () => {
    const dir = folder("Hollow box", "export default ({ cad }) => cad.box({ size: 10 }).subtract(cad.box({ size: 20, center: true }));\n");
    const path = join(dir, "preview.png");
    const before = new Uint8Array([1, 2, 3, 4]);
    writeFileSync(path, before);
    const run = capture();
    expect(await runCli(["build", dir], run.io, true)).toBe(1);
    expect(run.out.join("\n")).toContain("error model: The model is empty");
    expect(run.out.join("\n")).not.toContain("preview");
    expect(new Uint8Array(readFileSync(path))).toEqual(before);
  });

  it("says so, and exits 1, when it can't write it", async () => {
    const dir = folder("Shelf", "export default ({ cad }) => cad.box({ size: [80, 20, 4] });\n");
    mkdirSync(join(dir, "preview.png"));
    const run = capture();
    expect(await runCli(["build", dir], run.io, true)).toBe(1);
    expect(run.out.join("\n")).toMatch(/^error preview: .*preview\.png wasn't written: .* \(--no-preview skips it\)$/m);
    expect(await runCli(["build", dir, "--no-preview"], capture().io, true)).toBe(0);
  });
});
