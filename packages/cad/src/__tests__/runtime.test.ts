import { describe, expect, it } from "vitest";
import { evaluate, exportModel, fileStem, ops } from "../runtime.js";
import type { CadResult } from "../types.js";

const model = (body: string) => `export default function model({ cad, params }) {\n${body}\n}\n`;

async function run(source: string, params?: string): Promise<CadResult> {
  return evaluate({ files: { "model.js": source, ...(params ? { "params.json": params } : {}) } });
}

async function failure(source: string, params?: string) {
  const result = await run(source, params);
  if (result.ok) throw new Error("expected the build to fail");
  return result.error;
}

describe("evaluate", () => {
  it("builds a solid and reports its stats", async () => {
    const result = await run(model("  return cad.box({ size: [10, 20, 30] });"));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.parts).toHaveLength(1);
    expect(result.parts[0]!.name).toBe("Model");
    expect(result.parts[0]!.color).toMatch(/^#[0-9A-F]{6}$/);
    expect(result.parts[0]!.mesh.positions).toBeInstanceOf(Float32Array);
    expect(result.parts[0]!.mesh.indices).toBeInstanceOf(Uint32Array);
    expect(result.stats.bbox).toEqual({ min: [-5, -10, 0], max: [5, 10, 30] });
    expect(result.stats.volume).toBeCloseTo(6000, 6);
    expect(result.stats.area).toBeCloseTo(2 * (200 + 300 + 600), 6);
    expect(result.stats.triangles).toBe(12);
    expect(result.stats.watertight).toBe(true);
    expect(result.checks).toEqual([]);
  });

  it("names and colors parts", async () => {
    const result = await run(
      model('  return [{ name: "Base", solid: cad.box({ size: 10 }), color: "#abc" }, cad.box({ size: 5 }).translate(20, 0, 0)];'),
    );
    if (!result.ok) throw new Error(result.error.message);
    expect(result.parts.map((p) => [p.name, p.color])).toEqual([
      ["Base", "#AABBCC"],
      ["Part 2", expect.stringMatching(/^#/)],
    ]);
  });

  it("passes params.json's values, and overrides while a field is dragged", async () => {
    const source = model("  return cad.box({ size: [params.width, 10, params.tall ? 20 : 5] });");
    const params = JSON.stringify({ width: { value: 40, min: 10, max: 80 }, tall: true });
    const result = await run(source, params);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.stats.bbox.max).toEqual([20, 5, 20]);
    const dragged = await evaluate({ files: { "model.js": source, "params.json": params }, params: { width: 60, tall: false } });
    if (!dragged.ok) throw new Error(dragged.error.message);
    expect(dragged.stats.bbox.max).toEqual([30, 5, 5]);
  });

  it("skips the checks when asked", async () => {
    const files = { "model.js": model('  return [{ name: "A", solid: cad.box({ size: 10 }) }, { name: "B", solid: cad.box({ size: 10 }).translate(5, 0, 0) }];') };
    const checked = await evaluate({ files });
    const quick = await evaluate({ files, checks: false });
    if (!checked.ok || !quick.ok) throw new Error("expected both to build");
    expect(checked.checks).toHaveLength(1);
    expect(quick.checks).toEqual([]);
  });

  it("keeps the model's console output", async () => {
    const result = await run(model('  console.log("size", 10, { a: 1 });\n  console.warn("careful");\n  return cad.box({ size: 10 });'));
    expect(result.logs).toEqual(['size 10 {"a":1}', "warning: careful"]);
  });

  it("accepts the other ways to write the default export", async () => {
    expect((await run("export default ({ cad }) => cad.box({ size: 10 });\n")).ok).toBe(true);
    expect((await run("const size = 4;\nfunction model({ cad }) { return cad.sphere({ radius: size }); }\nexport { model as default };\n")).ok).toBe(true);
    expect((await run("export const wall = 2;\nexport default async function ({ cad }) { return cad.box({ size: 10 + wall }); }\n")).ok).toBe(true);
    expect((await run("#!/usr/bin/env node\nexport default function model({ cad }) { return cad.box({ size: 1 }); }\n")).ok).toBe(true);
  });
});

describe("build errors point at model.js's line and column", () => {
  it("syntax errors", async () => {
    const error = await failure("export default function model({ cad }) {\n  const a = ;\n  return cad.box({ size: 1 });\n}\n");
    expect(error).toMatchObject({ file: "model.js", line: 2, column: 13 });
    expect(error.message).toMatch(/^Syntax error: Unexpected token/);
  });

  it("errors thrown while the model runs", async () => {
    const error = await failure(model("  const size = 10;\n  return cad.box({ size: [size, size] });"));
    expect(error.message).toBe("box: size must be [x, y, z] or one number, got [10, 10].");
    expect(error).toMatchObject({ file: "model.js", line: 3, column: 14 });
  });

  it("the model's own mistakes", async () => {
    const error = await failure(model("  const part = undefined;\n  return part.solid;"));
    expect(error.message).toMatch(/^TypeError: Cannot read properties of undefined/);
    expect(error.line).toBe(3);
    const thrown = await failure(model('  throw new Error("too wide");'));
    expect(thrown).toMatchObject({ message: "too wide", line: 2 });
  });

  it("imports", async () => {
    const error = await failure('// A model\nimport { thing } from "./other.js";\nexport default function model({ cad }) { return cad.box({ size: 1 }); }\n');
    expect(error).toMatchObject({ file: "model.js", line: 2 });
    expect(error.message).toMatch(/can't import files or packages/);
    const dynamic = await failure(model('  const m = await import("fs");\n  return cad.box({ size: 1 });'));
    expect(dynamic.line).toBe(2);
  });

  it("a missing default export, or the wrong thing returned", async () => {
    expect((await failure("function model({ cad }) { return cad.box({ size: 1 }); }\n")).message).toMatch(/needs a default export/);
    expect((await failure("export default 42;\n")).message).toMatch(/must be a function/);
    expect((await failure(model("  return 5;"))).message).toMatch(/model must return a solid or a list of parts/);
    expect((await failure(model("  return cad.rect({ size: 5 });"))).message).toMatch(/returned a sketch/);
    expect((await failure(model('  return [{ name: "A", solid: cad.box({ size: 1 }), tint: "#fff" }];'))).message).toMatch(
      /unknown field "tint". Allowed: name, solid, color/,
    );
    expect((await failure(model('  return [{ name: "A", solid: cad.box({ size: 1 }) }, { name: "A", solid: cad.box({ size: 2 }) }];'))).message).toMatch(
      /Two parts are named "A"/,
    );
    expect((await failure(model('  return [{ name: "A", solid: cad.box({ size: 1 }), color: "blue" }];'))).message).toMatch(/hex color/);
  });

  it("params.json mistakes", async () => {
    const source = model("  return cad.box({ size: 10 });");
    const bad = await failure(source, '{\n  "width": { "value": 10 },\n  "height": { "value": }\n}\n');
    expect(bad.file).toBe("params.json");
    expect(bad.line).toBe(3);
    const unknown = await failure(source, '{ "width": { "value": 10, "maximum": 20 } }');
    expect(unknown.message).toMatch(/unknown field "maximum"/);
    expect((await failure(source, '{ "width": { "min": 1 } }')).message).toMatch(/needs a "value"/);
  });

  it("a missing model.js", async () => {
    const result = await evaluate({ files: {} });
    expect(result.ok).toBe(false);
  });
});

describe("export", () => {
  it("names the file after the design", async () => {
    const file = await exportModel({ files: { "model.js": model("  return cad.box({ size: 10 });") }, format: "stl", name: "Sensor Box (v2)" });
    expect(file.name).toBe("sensor-box-v2.stl");
    expect(file.bytes.length).toBe(84 + 12 * 50);
    expect(fileStem("")).toBe("model");
  });

  it("refuses a model that doesn't build", async () => {
    await expect(exportModel({ files: { "model.js": model("  return cad.box({ size: [1, 2] });") }, format: "glb" })).rejects.toThrow(
      /didn't build \(model.js, line 2\)/,
    );
  });

  it("runs through ops with the sandbox's context", async () => {
    const logs: unknown[] = [];
    const result = (await ops.evaluate({ files: { "model.js": model('  console.log("hi");\n  return cad.box({ size: 1 });') } }, { log: (...a) => logs.push(a.join(" ")), assets: {} })) as CadResult;
    expect(result.ok).toBe(true);
    expect(logs).toEqual(["hi"]);
  });
});

describe("the module's top level", () => {
  it("may await, and keeps line numbers", async () => {
    const result = await run("const size = await Promise.resolve(12);\nexport default ({ cad }) => cad.box({ size });\n");
    expect(result.ok).toBe(true);
    const error = await failure("await null;\nconst broken = undefined;\nbroken.solid;\nexport default ({ cad }) => cad.box({ size: 1 });\n");
    expect(error).toMatchObject({ line: 3 });
  });

  it("keeps line numbers when export and default are on different lines", async () => {
    const error = await failure("export\ndefault ({ cad }) =>\n  cad.box({ size: [1, 2] });\n");
    expect(error).toMatchObject({ line: 3, column: 7 });
  });

  it("doesn't call an anonymous default with the next line", async () => {
    const result = await run("export default function ({ cad }) { return cad.box({ size: 3 }); }\n(function () {})();\n");
    expect(result.ok).toBe(true);
  });

  it("caps segments and copies", async () => {
    expect((await failure(model("  return cad.cylinder({ diameter: 5, height: 5, segments: 100000 });"))).message).toBe("cylinder: segments can be at most 720, got 100000.");
    expect((await failure(model("  return cad.box({ size: 1 }).gridPattern({ count: [100, 100], step: [2, 2] });"))).message).toBe("gridPattern: at most 2000 copies, got 10000.");
  });
});
