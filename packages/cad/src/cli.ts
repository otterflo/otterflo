import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { deflateSync } from "node:zlib";
import { loadKernel } from "./kernel.js";
import { encodePng } from "./render/png.js";
import { drawPreview, PREVIEW_FILE } from "./render/preview.js";
import { RENDER_VIEWS, renderParts, type RenderView } from "./render/raster.js";
import { evaluate, exportModel, fileStem } from "./runtime.js";
import { starterFiles } from "./starter.js";
import type { BuildError, CadResult, Check, ExportFormat, ModelFiles } from "./types.js";

/*
 * otterflo-cad: builds a CAD model folder the way the Model view does, for agents in their
 * sandboxes. `build` prints the stats and every check, redraws the folder's preview.png (the
 * picture on the model's card) whenever the model builds, draws pictures with --render and writes
 * files with --export; it exits 1 on a build error or any error check. The model runs in a
 * worker thread, so a model that never finishes is stopped (--timeout).
 */

const FORMATS: readonly ExportFormat[] = ["stl", "3mf", "glb"];

export type CliOptions = {
  folder: string;
  json: boolean;
  render: RenderView[];
  out: string | null;
  exports: ExportFormat[];
  width: number;
  height: number;
  background: "light" | "transparent";
  timeoutSeconds: number;
  /** Redraw <folder>/preview.png whenever the model builds (default true; --no-preview). */
  preview: boolean;
};

type Job = { options: CliOptions; files: ModelFiles; name: string };

type JobResult = {
  result: CadResult;
  /** preview.png's path, when it was written. */
  preview?: string;
  previewError?: string;
  renders: string[];
  exports: string[];
  exportError?: string;
};

export type Io = { out(text: string): void; err(text: string): void };

const here = (() => {
  try {
    return dirname(fileURLToPath(import.meta.url));
  } catch {
    return process.cwd();
  }
})();

function readmePath(): string {
  const beside = join(here, "README.md");
  return existsSync(beside) ? beside : resolve(here, "..", "README.md");
}

export function usage(): string {
  return `otterflo-cad: build, check, picture and export Otterflo CAD models.

Usage:
  otterflo-cad build <folder> [--render iso,front,top,right,back] [--out <dir>]
                              [--export stl,3mf,glb] [--json] [--size 960x720]
                              [--background light|transparent] [--timeout <seconds>]
                              [--no-preview]
  otterflo-cad new <folder> [--name <name>]    write a starter model (design.json, model.js, params.json)
  otterflo-cad docs                            print the modeling API reference
  otterflo-cad --help

A CAD model is a folder with design.json ({ "kind": "cad" }), model.js and params.json.
build prints the size, volume and every check, one per line ("error Base: …"), and exits 1
on a build error or any error check. --render writes PNG pictures (views: ${RENDER_VIEWS.join(", ")})
to --out (default: a new temporary folder, printed). --export writes the files to --out, or to
the model's exports/ folder. Whenever the model builds, error checks or not, build also redraws
the folder's ${PREVIEW_FILE}, the picture on the model's card in Otterflo, and prints its path. A
build that fails (a syntax error, a throw, a bad params.json) leaves it as it was, as does a model
with nothing to draw; --no-preview skips it.

The modeling API (every function, argument and an example): ${readmePath()}
`;
}

export function parseArgs(argv: string[]): { command: string; options: CliOptions; name?: string } {
  const [command = "help", ...rest] = argv;
  const options: CliOptions = {
    folder: "",
    json: false,
    render: [],
    out: null,
    exports: [],
    width: 960,
    height: 720,
    background: "light",
    timeoutSeconds: 60,
    preview: true,
  };
  let name: string | undefined;
  const value = (flag: string, i: number) => {
    const v = rest[i + 1];
    if (v === undefined || v.startsWith("--")) throw new Error(`${flag} needs a value.`);
    return v;
  };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    const [flag, inline] = arg.startsWith("--") && arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : [arg, undefined];
    const take = () => {
      if (inline !== undefined) return inline;
      const v = value(flag, i);
      i++;
      return v;
    };
    switch (flag) {
      case "--json":
        options.json = true;
        break;
      case "--render": {
        const views = take().split(",").map((v) => v.trim()).filter(Boolean);
        for (const view of views) {
          if (!RENDER_VIEWS.includes(view as RenderView)) throw new Error(`Unknown view "${view}". Views: ${RENDER_VIEWS.join(", ")}.`);
        }
        options.render = views as RenderView[];
        break;
      }
      case "--export": {
        const formats = take().split(",").map((v) => v.trim().toLowerCase()).filter(Boolean);
        for (const format of formats) {
          if (!FORMATS.includes(format as ExportFormat)) throw new Error(`Unknown export format "${format}". Formats: ${FORMATS.join(", ")}.`);
        }
        options.exports = formats as ExportFormat[];
        break;
      }
      case "--out":
        options.out = take();
        break;
      case "--size": {
        const m = /^(\d+)x(\d+)$/.exec(take());
        if (!m) throw new Error("--size takes <width>x<height>, such as 960x720.");
        options.width = Math.min(4096, Math.max(64, Number(m[1])));
        options.height = Math.min(4096, Math.max(64, Number(m[2])));
        break;
      }
      case "--background": {
        const v = take();
        if (v !== "light" && v !== "transparent") throw new Error('--background is "light" or "transparent".');
        options.background = v;
        break;
      }
      case "--timeout": {
        const v = Number(take());
        if (!Number.isFinite(v) || v < 0) throw new Error("--timeout takes seconds (0 runs without a limit).");
        options.timeoutSeconds = v;
        break;
      }
      case "--no-preview":
        if (inline !== undefined) throw new Error("--no-preview takes no value.");
        options.preview = false;
        break;
      case "--name":
        name = take();
        break;
      case "-h":
      case "--help":
        return { command: "help", options };
      default:
        if (flag.startsWith("-")) throw new Error(`Unknown option ${flag}. See otterflo-cad --help.`);
        if (options.folder) throw new Error(`One folder at a time (got "${options.folder}" and "${flag}").`);
        options.folder = flag;
    }
  }
  return { command, options, name };
}

function readFolder(folder: string): ModelFiles {
  const files: ModelFiles = {};
  for (const name of ["model.js", "params.json", "design.json"]) {
    const path = join(folder, name);
    if (existsSync(path)) files[name] = readFileSync(path, "utf8");
  }
  return files;
}

async function kernelBytes(): Promise<Uint8Array | undefined> {
  const beside = join(here, "manifold.wasm");
  return existsSync(beside) ? new Uint8Array(readFileSync(beside)) : undefined;
}

/** The work: build, pictures, files. Runs in the worker (or inline with --timeout 0). */
export async function runJob(job: Job): Promise<JobResult> {
  await loadKernel(await kernelBytes());
  const { options, files, name } = job;
  const result = await evaluate({ files });
  const renders: string[] = [];
  const exportsWritten: string[] = [];
  if (!result.ok) return { result, renders, exports: exportsWritten };

  // The card's picture, the same as the runtime's preview op draws: the model as it is now, error
  // checks or not (a picture of the current state beats a stale one). An empty model has none.
  let preview: string | undefined;
  let previewError: string | undefined;
  if (options.preview && result.parts.some((part) => part.mesh.indices.length > 0)) {
    const path = join(resolve(options.folder), PREVIEW_FILE);
    try {
      const png = (await drawPreview(result.parts)).png;
      // The same picture again isn't written: each write is a new version of the file in Otterflo.
      if (!samePicture(path, png)) writeFileSync(path, png);
      preview = path;
    } catch (err) {
      previewError = `${path} wasn't written: ${(err as Error).message} (--no-preview skips it)`;
    }
  }

  if (options.render.length) {
    const dir = options.out ? resolve(options.out) : mkdtempSync(join(tmpdir(), "otterflo-cad-"));
    mkdirSync(dir, { recursive: true });
    for (const view of options.render) {
      const picture = renderParts(result.parts, { view, width: options.width, height: options.height, background: options.background });
      const png = encodePng(picture.width, picture.height, picture.rgba, (data) => deflateSync(data, { level: 9 }));
      const path = join(dir, `${fileStem(name)}-${view}.png`);
      writeFileSync(path, png);
      renders.push(path);
    }
  }

  let exportError: string | undefined;
  if (options.exports.length) {
    const dir = options.out ? resolve(options.out) : join(resolve(options.folder), "exports");
    mkdirSync(dir, { recursive: true });
    for (const format of options.exports) {
      try {
        const file = await exportModel({ files, format, name });
        const path = join(dir, file.name);
        writeFileSync(path, file.bytes);
        exportsWritten.push(path);
      } catch (err) {
        exportError = (err as Error).message;
      }
    }
  }
  return { result, preview, previewError, renders, exports: exportsWritten, exportError };
}

/** What the main thread needs from a job: the meshes stay in the worker, their triangle counts come back. */
function withoutMeshes(job: JobResult): JobResult {
  if (!job.result.ok) return job;
  const parts = job.result.parts.map((p) => ({
    ...p,
    mesh: { positions: new Float32Array(0), indices: new Uint32Array(0) },
    triangles: p.mesh.indices.length / 3,
  }));
  return { ...job, result: { ...job.result, parts } };
}

function trianglesOf(part: { mesh: { indices: Uint32Array }; triangles?: number }): number {
  return part.triangles ?? part.mesh.indices.length / 3;
}

function runInWorker(job: Job, timeoutSeconds: number): Promise<JobResult> {
  return new Promise((done, fail) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: job });
    const timer =
      timeoutSeconds > 0
        ? setTimeout(() => {
            void worker.terminate();
            fail(new Error(`The model ran for over ${timeoutSeconds}s and was stopped. Look for a loop that never ends, or raise --timeout.`));
          }, timeoutSeconds * 1000)
        : null;
    worker.once("message", (message: JobResult | { crash: string }) => {
      if (timer) clearTimeout(timer);
      void worker.terminate();
      if ("crash" in message) fail(new Error(message.crash));
      else done(message);
    });
    worker.once("error", (err) => {
      if (timer) clearTimeout(timer);
      fail(err);
    });
  });
}

function fmt(n: number, digits = 2): string {
  return Number(n.toFixed(digits)).toLocaleString("en-US");
}

function where(error: BuildError): string {
  return error.line ? `${error.file}:${error.line}${error.column ? `:${error.column}` : ""}` : error.file;
}

export function checkLine(check: Check): string {
  const subject = check.at?.part ?? "model";
  const point = check.at?.point ? ` (at ${check.at.point.map((v) => fmt(v, 1)).join(", ")})` : "";
  return `${check.severity} ${subject}: ${check.message}${point}`;
}

function summary(name: string, job: JobResult): string {
  const lines: string[] = [];
  const { result } = job;
  if (!result.ok) {
    lines.push(`error ${where(result.error)}: ${result.error.message}`);
    for (const log of result.logs) lines.push(`log: ${log}`);
    return lines.join("\n");
  }
  const { bbox, volume, area, triangles, watertight } = result.stats;
  const size = bbox.max.map((v, i) => v - bbox.min[i]!);
  lines.push(`Built ${name}: ${result.parts.length} part${result.parts.length === 1 ? "" : "s"} (${result.parts.map((p) => p.name).join(", ")})`);
  lines.push(`size ${size.map((v) => fmt(v)).join(" × ")} mm · volume ${fmt(volume / 1000)} cm³ · surface ${fmt(area / 100)} cm² · ${triangles.toLocaleString("en-US")} triangles · ${watertight ? "watertight" : "NOT watertight"}`);
  lines.push(`box from (${bbox.min.map((v) => fmt(v)).join(", ")}) to (${bbox.max.map((v) => fmt(v)).join(", ")}) mm`);
  for (const log of result.logs) lines.push(`log: ${log}`);
  if (result.checks.length) for (const check of result.checks) lines.push(checkLine(check));
  else lines.push("No problems found.");
  if (job.preview) lines.push(`preview: ${job.preview}`);
  if (job.previewError) lines.push(`error preview: ${job.previewError}`);
  for (const path of job.renders) lines.push(`picture: ${path}`);
  for (const path of job.exports) lines.push(`export: ${path}`);
  if (job.exportError) lines.push(`error export: ${job.exportError}`);
  return lines.join("\n");
}

function jsonReport(name: string, job: JobResult): unknown {
  const { result } = job;
  if (!result.ok) return { ok: false, name, error: result.error, logs: result.logs };
  return {
    ok: true,
    name,
    stats: result.stats,
    parts: result.parts.map((p) => ({ name: p.name, color: p.color, triangles: trianglesOf(p) })),
    checks: result.checks,
    logs: result.logs,
    preview: job.preview ?? null,
    ...(job.previewError ? { previewError: job.previewError } : {}),
    renders: job.renders,
    exports: job.exports,
    ...(job.exportError ? { exportError: job.exportError } : {}),
  };
}

/** Runs one command line; returns the exit code. */
export async function runCli(argv: string[], io: Io, inline = false): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    io.err(`otterflo-cad: ${(err as Error).message}`);
    return 2;
  }
  const { command, options } = parsed;

  if (command === "help" || command === "--help" || command === "-h") {
    io.out(usage());
    return 0;
  }
  if (command === "docs") {
    const path = readmePath();
    if (!existsSync(path)) {
      io.err(`otterflo-cad: the reference isn't beside the CLI (${path}).`);
      return 1;
    }
    io.out(readFileSync(path, "utf8"));
    return 0;
  }
  if (command === "new") {
    if (!options.folder) {
      io.err("otterflo-cad new: which folder? otterflo-cad new <folder>");
      return 2;
    }
    const folder = resolve(options.folder);
    if (existsSync(join(folder, "model.js"))) {
      io.err(`otterflo-cad new: ${folder} already has a model.js.`);
      return 1;
    }
    mkdirSync(folder, { recursive: true });
    for (const [file, text] of Object.entries(starterFiles(parsed.name ?? basename(folder)))) writeFileSync(join(folder, file), text);
    io.out(`Wrote a starter model to ${folder}. Build it: otterflo-cad build ${options.folder} --render iso`);
    return 0;
  }
  if (command !== "build") {
    io.err(`otterflo-cad: unknown command "${command}". See otterflo-cad --help.`);
    return 2;
  }
  if (!options.folder) {
    io.err("otterflo-cad build: which folder? otterflo-cad build <folder>");
    return 2;
  }
  const folder = resolve(options.folder);
  if (!existsSync(join(folder, "model.js"))) {
    io.err(`otterflo-cad build: ${folder} has no model.js. A CAD model folder holds design.json, model.js and params.json.`);
    return 1;
  }
  const files = readFolder(folder);
  const name = basename(folder);
  const job: Job = { options: { ...options, folder }, files, name };

  let result: JobResult;
  try {
    result = inline || options.timeoutSeconds === 0 ? await runJob(job) : await runInWorker(job, options.timeoutSeconds);
  } catch (err) {
    const message = (err as Error).message;
    if (options.json) io.out(JSON.stringify({ ok: false, name, error: { message, file: "model.js" }, logs: [] }, null, 2));
    else io.err(`error model.js: ${message}`);
    return 1;
  }

  if (options.json) io.out(JSON.stringify(jsonReport(name, result), null, 2));
  else io.out(summary(name, result));

  const failed = !result.result.ok || result.result.checks.some((c) => c.severity === "error") || Boolean(result.exportError) || Boolean(result.previewError);
  return failed ? 1 : 0;
}

// ── Entry ──────────────────────────────────────────────────────────────────────────────────────

const isEntry = (() => {
  if (!isMainThread) return false;
  try {
    return process.argv[1] !== undefined && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (!isMainThread && parentPort && workerData && (workerData as Job).options) {
  runJob(workerData as Job).then(
    (result) => parentPort!.postMessage(withoutMeshes(result)),
    (err: Error) => parentPort!.postMessage({ crash: err?.message ?? String(err) }),
  );
} else if (isEntry) {
  runCli(process.argv.slice(2), {
    out: (text) => process.stdout.write(`${text}\n`),
    err: (text) => process.stderr.write(`${text}\n`),
  }).then(
    (code) => {
      process.exitCode = code;
    },
    (err: Error) => {
      process.stderr.write(`otterflo-cad: ${err?.stack ?? err}\n`);
      process.exitCode = 1;
    },
  );
}

/** True when `path` already holds exactly these bytes. */
function samePicture(path: string, bytes: Uint8Array): boolean {
  if (!existsSync(path)) return false;
  try {
    const current = readFileSync(path);
    return current.length === bytes.length && current.equals(bytes);
  } catch {
    return false;
  }
}
