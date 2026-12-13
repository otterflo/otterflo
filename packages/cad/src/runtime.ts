import { Arena, CadError, createCad, Sketch, Solid } from "./api.js";
import { runChecks, type BuiltPart } from "./checks.js";
import { isHexColor, normalizeHex, PART_PALETTE } from "./color.js";
import { compileModel, locate, ModelError } from "./compile.js";
import { to3mf } from "./export/threemf.js";
import { toGlb } from "./export/glb.js";
import { toStl } from "./export/stl.js";
import { KERNEL_WASM } from "./constants.js";
import { isKernelFailure, loadKernel, resetKernel, type Kernel } from "./kernel.js";
import { isWatertight, meshBounds, meshOf } from "./mesh.js";
import { paramValues, parseParams, ParamsError } from "./params.js";
import { drawPreview, previewSize, PREVIEW_FILE, type Preview } from "./render/preview.js";
import type { BuildError, CadPart, CadResult, ExportFormat, ExportResult, ModelFiles, RuntimeContext } from "./types.js";

/*
 * The CAD runtime (contracts: CAD and PCB designers, section 2): the same ops run in the web
 * app's sandbox, where the kernel's bytes come in `ctx.assets`, and in the CLI on Node.
 * `ops.evaluate({ files })` → CadResult; `ops.export({ files, format, name? })` → { name, bytes };
 * `ops.preview({ files, width?, height? })` → { png, width, height }, the card's picture.
 * Nothing on these paths uses node APIs: the sandbox bundles this file for a browser worker.
 */

export { KERNEL_WASM, PREVIEW_FILE };
export type { CadResult, ExportFormat, ExportResult, ModelFiles, Preview, RuntimeContext };

export type EvaluateInput = {
  files: ModelFiles;
  /** Values to use instead of params.json's, such as a field being dragged before it's saved. */
  params?: Record<string, number | boolean | string>;
  /** false skips the checks (an empty list), for quicker rebuilds while a field is dragged. */
  checks?: boolean;
};

export type ExportInput = EvaluateInput & { format: ExportFormat; name?: string };

export type PreviewInput = Omit<EvaluateInput, "checks"> & {
  /** Pixels, a whole number from 16 to 2048 (default 640). */
  width?: number;
  /** Pixels, a whole number from 16 to 2048 (default 400). */
  height?: number;
};

/**
 * A model that didn't build, as ops that return something other than a CadResult report it
 * (`preview`): thrown with `evaluate`'s BuildError on `.error` (as the PCB runtime's
 * PcbBuildError has it) and as its own fields (message, file, line, column), so the design
 * sandbox hands the same four on to the app either way it reads them. Its name stays "Error",
 * because the sandbox puts any other name in front of an error's own message.
 */
export class ModelBuildError extends Error {
  /** `evaluate`'s `error`, as it is. */
  declare readonly error: BuildError;
  declare readonly file: string;
  declare readonly line?: number;
  declare readonly column?: number;
  /** The model's console lines before it failed. */
  declare readonly logs: string[];

  constructor(error: BuildError, logs: string[] = []) {
    super(error.message);
    this.error = error;
    this.file = error.file;
    if (error.line !== undefined) this.line = error.line;
    if (error.column !== undefined) this.column = error.column;
    this.logs = logs;
  }

  toJSON(): BuildError {
    return { ...this.error };
  }
}

type Built =
  | { ok: true; parts: (BuiltPart & { color: string })[]; params: Record<string, number | boolean | string>; logs: string[]; arena: Arena; kernel: Kernel }
  | { ok: false; error: BuildError; logs: string[] };

function text(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Solid) return "[solid]";
  if (value instanceof Sketch) return "[sketch]";
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function kernelFor(ctx: RuntimeContext | undefined): Promise<Kernel> {
  const wasm = ctx?.assets?.[KERNEL_WASM];
  return loadKernel(wasm);
}

const PART_KEYS = new Set(["name", "solid", "color"]);

const KERNEL_STOPPED = "The geometry kernel stopped while building this model (it may be too big or too detailed). Try fewer segments or copies.";

/** Runs model.js and keeps the kernel's solids (free them with `arena.dispose()`). */
async function build(input: EvaluateInput, ctx?: RuntimeContext): Promise<Built> {
  const logs: string[] = [];
  const say = (level: string) => (...args: unknown[]) => {
    const line = (level ? `${level}: ` : "") + args.map(text).join(" ");
    logs.push(line);
    ctx?.log(line);
  };
  const shim = { log: say(""), info: say(""), debug: say(""), warn: say("warning"), error: say("error") };

  const source = input.files?.["model.js"];
  if (typeof source !== "string" || !source.trim()) {
    return { ok: false, error: { message: "model.js is missing or empty.", file: "model.js" }, logs };
  }

  let params: Record<string, number | boolean | string>;
  try {
    params = paramValues(parseParams(input.files["params.json"]), input.params);
  } catch (err) {
    if (err instanceof ParamsError) return { ok: false, error: err.error, logs };
    throw err;
  }

  let module: ReturnType<typeof compileModel>;
  try {
    module = compileModel(source);
  } catch (err) {
    if (err instanceof ModelError) return { ok: false, error: err.error, logs };
    throw err;
  }

  const kernel = await kernelFor(ctx);
  const arena = new Arena();
  const fail = (err: unknown): Built => {
    arena.dispose();
    if (isKernelFailure(err)) {
      // The kernel can't be used again: the next build loads a fresh one.
      resetKernel();
      return { ok: false, error: { message: KERNEL_STOPPED, file: "model.js", ...locate(err) }, logs };
    }
    const message = err instanceof Error ? (err instanceof CadError || err.name === "Error" ? err.message : `${err.name}: ${err.message}`) : `The model threw ${text(err)}.`;
    return { ok: false, error: { message, file: "model.js", ...locate(err) }, logs };
  };

  let returned: unknown;
  try {
    const model = await module(shim);
    if (typeof model !== "function") {
      arena.dispose();
      return { ok: false, error: { message: `model.js's default export must be a function, such as export default function model({ cad, params }) { … }; got ${typeof model}.`, file: "model.js" }, logs };
    }
    const cad = createCad(kernel, arena);
    returned = await (model as (args: unknown) => unknown)({ cad, params: Object.freeze({ ...params }) });
  } catch (err) {
    return fail(err);
  }

  try {
    const parts = toParts(returned);
    const built = parts.map((part) => ({ ...part, m: part.solid.m, mesh: meshOf(part.solid.m) }));
    return { ok: true, parts: built, params, logs, arena, kernel };
  } catch (err) {
    return fail(err);
  }
}

function toParts(returned: unknown): { name: string; solid: Solid; color: string }[] {
  const list = Array.isArray(returned) ? returned : [returned];
  if (returned instanceof Sketch) throw new CadError("model returned a sketch: extrude or revolve it into a solid first, such as sketch.extrude({ height: 5 }).");
  if (!Array.isArray(returned) && !(returned instanceof Solid)) {
    throw new CadError(`model must return a solid or a list of parts [{ name, solid, color }]; it returned ${returned === undefined ? "nothing" : text(returned)}.`);
  }
  if (!list.length) throw new CadError("model returned an empty list of parts.");
  const names = new Set<string>();
  return list.map((item, i) => {
    let name = list.length === 1 ? "Model" : `Part ${i + 1}`;
    let solid: unknown = item;
    let color: unknown;
    if (!(item instanceof Solid)) {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new CadError(`model's part ${i + 1} must be a solid or { name, solid, color }, got ${text(item)}.`);
      for (const key of Object.keys(item)) {
        if (!PART_KEYS.has(key)) throw new CadError(`model's part ${i + 1} has an unknown field "${key}". Allowed: name, solid, color.`);
      }
      const part = item as { name?: unknown; solid?: unknown; color?: unknown };
      if (part.name !== undefined) {
        if (typeof part.name !== "string" || !part.name.trim()) throw new CadError(`model's part ${i + 1}: name must be text.`);
        name = part.name.trim();
      }
      solid = part.solid;
      color = part.color;
      if (solid instanceof Sketch) throw new CadError(`part "${name}" is a sketch: extrude or revolve it into a solid first.`);
      if (!(solid instanceof Solid)) throw new CadError(`part "${name}" needs a solid, got ${solid === undefined ? "nothing" : text(solid)}.`);
      if (color !== undefined && !isHexColor(color)) throw new CadError(`part "${name}": color must be a hex color such as "#8C9BB0", got ${text(color)}.`);
    }
    if (names.has(name)) throw new CadError(`Two parts are named "${name}"; each part needs its own name.`);
    names.add(name);
    return { name, solid: solid as Solid, color: color ? normalizeHex(color as string) : PART_PALETTE[i % PART_PALETTE.length]! };
  });
}

/** Builds model.js with params.json: meshes per part, stats and checks. */
export async function evaluate(input: EvaluateInput, ctx?: RuntimeContext): Promise<CadResult> {
  const built = await build(input, ctx);
  if (!built.ok) return built;
  try {
    const parts: CadPart[] = built.parts.map((p) => ({ name: p.name, color: p.color, mesh: p.mesh }));
    let volume = 0;
    let area = 0;
    let triangles = 0;
    let watertight = true;
    for (const p of built.parts) {
      if (p.m.isEmpty()) continue;
      volume += p.m.volume();
      area += p.m.surfaceArea();
      triangles += p.mesh.indices.length / 3;
      watertight &&= isWatertight(p.mesh);
    }
    const checks = input.checks === false ? [] : runChecks(built.kernel, built.arena, built.parts, built.params);
    if (!built.parts.some((p) => !p.m.isEmpty())) watertight = false;
    return {
      ok: true,
      parts,
      stats: { bbox: meshBounds(parts.map((p) => p.mesh)), volume, area, triangles, watertight },
      checks,
      logs: built.logs,
    };
  } catch (err) {
    if (!isKernelFailure(err)) throw err;
    resetKernel();
    return { ok: false, error: { message: KERNEL_STOPPED, file: "model.js" }, logs: built.logs };
  } finally {
    built.arena.dispose();
  }
}

/** A file name from a design's name: "Sensor enclosure" → "sensor-enclosure". */
export function fileStem(name: string | undefined): string {
  const stem = (name ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return stem || "model";
}

/** Builds the model and writes one file: STL (every part in one), 3MF (parts with colors) or GLB (meshes with colors). */
export async function exportModel(input: ExportInput, ctx?: RuntimeContext): Promise<ExportResult> {
  const format = input.format;
  if (format !== "stl" && format !== "3mf" && format !== "glb") throw new Error(`Unknown export format "${String(format)}": use stl, 3mf or glb.`);
  const built = await build(input, ctx);
  if (!built.ok) {
    const where = built.error.line ? ` (${built.error.file}, line ${built.error.line})` : "";
    throw new Error(`The model didn't build${where}: ${built.error.message}`);
  }
  try {
    const parts: CadPart[] = built.parts.filter((p) => !p.m.isEmpty()).map((p) => ({ name: p.name, color: p.color, mesh: p.mesh }));
    if (!parts.length) throw new Error("The model is empty: nothing to export.");
    const title = input.name?.trim() || "Model";
    const stem = fileStem(input.name);
    const bytes = format === "stl" ? toStl(parts, title) : format === "3mf" ? to3mf(parts, title) : toGlb(parts, title);
    return { name: `${stem}.${format}`, bytes };
  } catch (err) {
    if (isKernelFailure(err)) {
      resetKernel();
      throw new Error(KERNEL_STOPPED);
    }
    throw err;
  } finally {
    built.arena.dispose();
  }
}

/**
 * Builds the model and draws its preview, the picture for preview.png: the assembled model from
 * the iso view, on a transparent ground, as a PNG (640 × 400 unless asked). The checks don't run:
 * they don't change the picture. A model that doesn't build rejects with a ModelBuildError
 * (`evaluate`'s BuildError as its fields); an empty one with "The model is empty: nothing to draw."
 */
export async function preview(input: PreviewInput, ctx?: RuntimeContext): Promise<Preview> {
  const size = previewSize(input);
  const built = await build(input, ctx);
  if (!built.ok) throw new ModelBuildError(built.error, built.logs);
  // The meshes are copies: the kernel's memory goes back before the picture takes its own.
  const parts: CadPart[] = built.parts.map((p) => ({ name: p.name, color: p.color, mesh: p.mesh }));
  built.arena.dispose();
  return drawPreview(parts, size);
}

/** The ops the sandbox and the CLI call by name. */
export const ops = {
  evaluate: (input: EvaluateInput, ctx?: RuntimeContext) => evaluate(input, ctx),
  export: (input: ExportInput, ctx?: RuntimeContext) => exportModel(input, ctx),
  preview: (input: PreviewInput, ctx?: RuntimeContext) => preview(input, ctx),
} satisfies Record<string, (input: any, ctx: RuntimeContext) => Promise<unknown> | unknown>;
