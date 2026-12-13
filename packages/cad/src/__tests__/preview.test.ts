import { describe, expect, it } from "vitest";
import { decodePng, inkBounds } from "../render/__tests__/decode-png.js";
import { pngSize } from "../render/png.js";
import { evaluate, ModelBuildError, ops, PREVIEW_FILE, type PreviewInput } from "../runtime.js";
import { SAMPLES } from "../samples.js";
import { starterFiles } from "../starter.js";
import type { BuildError, ModelFiles, RuntimeContext } from "../types.js";

const model = (body: string) => `export default function model({ cad, params }) {\n${body}\n}\n`;
const sample = (id: string) => SAMPLES.find((s) => s.id === id)!.files;

async function rejection(input: PreviewInput, ctx?: RuntimeContext): Promise<ModelBuildError> {
  const error = await ops.preview(input, ctx).then(
    () => null,
    (err: unknown) => err,
  );
  if (!(error instanceof ModelBuildError)) throw new Error(`expected a ModelBuildError, got ${String(error)}`);
  return error;
}

/** What crosses the design sandbox from a thrown error without `.error`: its message and its own file, line and column (the worker's toRunError). */
function crossed(error: Error): Partial<BuildError> {
  const { file, line, column } = error as Error & Partial<BuildError>;
  return { message: error.message, ...(file !== undefined ? { file } : {}), ...(line !== undefined ? { line } : {}), ...(column !== undefined ? { column } : {}) };
}

describe("the preview op", () => {
  it("draws the model as a 640 × 400 PNG on a transparent ground, the model in the middle", async () => {
    const result = await ops.preview({ files: starterFiles("Enclosure") });
    expect(PREVIEW_FILE).toBe("preview.png");
    expect(result.width).toBe(640);
    expect(result.height).toBe(400);
    expect(result.png).toBeInstanceOf(Uint8Array);
    expect(pngSize(result.png)).toEqual({ width: 640, height: 400 });

    const picture = decodePng(result.png);
    const alpha = (x: number, y: number) => picture.rgba[(y * picture.width + x) * 4 + 3];
    for (const [x, y] of [[0, 0], [639, 0], [0, 399], [639, 399], [320, 0], [320, 399], [0, 200], [639, 200]] as const) expect(alpha(x, y)).toBe(0);
    expect(alpha(320, 200)).toBe(255);

    // Centered, with about 8% to spare on its tighter side and no less on the other.
    const bounds = inkBounds(picture)!;
    const room = [bounds.left, 639 - bounds.right, bounds.top, 399 - bounds.bottom];
    expect(Math.abs(room[0]! - room[1]!)).toBeLessThanOrEqual(2);
    expect(Math.abs(room[2]! - room[3]!)).toBeLessThanOrEqual(2);
    const tight = Math.min((room[0]! + room[1]!) / 2 / 640, (room[2]! + room[3]!) / 2 / 400);
    expect(tight).toBeGreaterThan(0.07);
    expect(tight).toBeLessThan(0.09);
  });

  it("draws at the size asked, with the params given", async () => {
    const files = { "model.js": model("  return cad.box({ size: [params.width, 20, 10] });"), "params.json": JSON.stringify({ width: { value: 20 } }) };
    const square = await ops.preview({ files, width: 200, height: 200 });
    expect(pngSize(square.png)).toEqual({ width: 200, height: 200 });
    expect([square.width, square.height]).toEqual([200, 200]);
    const wide = decodePng((await ops.preview({ files, params: { width: 200 }, width: 200, height: 200 })).png);
    const narrow = decodePng(square.png);
    const span = (p: typeof wide) => {
      const b = inkBounds(p)!;
      return (b.bottom - b.top) / (b.right - b.left);
    };
    // A long bar is short in the picture; a cube-ish box is tall.
    expect(span(wide)).toBeLessThan(span(narrow));
  });

  it("is the same picture every time", async () => {
    const files = sample("bracket");
    const [a, b] = await Promise.all([ops.preview({ files }), ops.preview({ files })]);
    expect(a.png).toEqual(b.png);
  });

  it("rejects a model that doesn't build with evaluate's error, field for field", async () => {
    const broken: [string, ModelFiles][] = [
      ["the broken sample (an unknown argument, line 5)", sample("broken")],
      ["a syntax error", { "model.js": "export default function model({ cad }) {\n  const a = ;\n}\n" }],
      ["a thrown error", { "model.js": model('  throw new Error("too wide");') }],
      ["the wrong thing returned", { "model.js": model("  return 5;") }],
      ["bad params.json", { "model.js": model("  return cad.box({ size: 1 });"), "params.json": "{ width: 1 }" }],
      ["no model.js", {}],
    ];
    for (const [what, files] of broken) {
      const evaluated = await evaluate({ files });
      if (evaluated.ok) throw new Error(`${what}: expected evaluate to fail`);
      const error = await rejection({ files });
      expect(crossed(error), what).toEqual(evaluated.error);
      expect(error.error, what).toEqual(evaluated.error);
      expect(error.toJSON(), what).toEqual(evaluated.error);
      // Any other name would be put in front of the message on its way out of the sandbox.
      expect(error.name, what).toBe("Error");
    }
  });

  it("keeps the model's console lines on its error and hands them to ctx.log", async () => {
    const lines: string[] = [];
    const error = await rejection(
      { files: { "model.js": model('  console.log("measuring", 3);\n  return cad.box({ width: 1 });') } },
      { log: (line: unknown) => lines.push(String(line)), assets: {} },
    );
    expect(error).toMatchObject({ file: "model.js", line: 3 });
    expect(error.logs).toEqual(["measuring 3"]);
    expect(lines).toEqual(["measuring 3"]);
  });

  it("refuses an empty model, and sizes it can't draw", async () => {
    const empty = { "model.js": model("  return cad.box({ size: 10 }).subtract(cad.box({ size: 20, center: true }));") };
    await expect(ops.preview({ files: empty })).rejects.toThrow("The model is empty: nothing to draw.");
    const files = sample("bracket");
    for (const size of [{ width: 0 }, { width: 15 }, { height: 2049 }, { width: 320.5 }, { height: Number.NaN }, { width: "640" as unknown as number }]) {
      await expect(ops.preview({ files, ...size }), JSON.stringify(size)).rejects.toThrow(/^preview: (width|height) must be a whole number of pixels from 16 to 2048, got /);
    }
    expect((await ops.preview({ files, width: 16, height: 2048 })).height).toBe(2048);
  });
});
