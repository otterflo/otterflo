import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Built, type PcbFiles } from "./evaluate.js";
import { FAMILIES } from "./footprints/library.js";
import { LayoutError, layoutErrorToBuildError, serializeLayout } from "./layout.js";
import { exportFab, layoutSchematic, renderBoard, renderPreview, renderSchematic, route } from "./outputs.js";
import { toBuildError } from "./source.js";
import type { BuildError, Check, Layout, RouteResult } from "./types.js";

/*
 * otterflo-pcb: what agents run in their sandbox (contracts: "CLIs in the agent sandboxes").
 *
 *   otterflo-pcb build <folder> [--json] [--route] [--reroute] [--render board,top,bottom,schematic]
 *                               [--out <dir>] [--export fab] [--no-preview]
 *   otterflo-pcb footprints
 *   otterflo-pcb docs
 *
 * Prints the stats, then every check on a line of its own, and exits 1 when any is an error. Every
 * build also refreshes the design's preview.png, checks or not: a circuit that doesn't build keeps
 * the last one (contracts: "Addendum: previews").
 */

const VIEWS = ["board", "top", "bottom", "schematic"] as const;
type View = (typeof VIEWS)[number];

function readmePath(): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const p of [join(here, "README.md"), join(here, "..", "README.md")]) if (existsSync(p)) return p;
  return null;
}

const HELP = `otterflo-pcb: build, check, route, render and export an Otterflo PCB design.

Usage:
  otterflo-pcb build <folder> [options]   Build circuit.js + layout.json, print stats and every check
  otterflo-pcb footprints                 List the footprint library
  otterflo-pcb docs                       Print the full reference (the circuit API, footprints, layout.json)

Options for build:
  --route              Route unrouted connections and write the tracks into layout.json
  --reroute            Remove unlocked tracks and vias first, then route everything
  --render <views>     Write PNGs: board, top, bottom, schematic (comma-separated)
  --out <dir>          Where renders go (default: a new temporary folder, printed)
  --export fab         Write Gerbers, drill files, bom.csv, positions.csv and a zip into <folder>/fab/
  --no-preview         Don't redraw <folder>/preview.png, the picture on the design's card (every build redraws it)
                       (a build with no errors redraws it, after --route)
  --timeout <seconds>  Stop routing after this long (default 60)
  --json               Print one JSON object instead of text

Exits 1 when any check is an error (or the build fails), 2 on a usage mistake.
Full reference: ${readmePath() ?? "packages/pcb/README.md in the Otterflo repository"}
`;

interface Args {
  command: string;
  folder?: string;
  json: boolean;
  route: boolean;
  reroute: boolean;
  render: View[];
  out?: string;
  exportFab: boolean;
  preview: boolean;
  timeoutMs: number;
}

class UsageError extends Error {}

function parseArgs(argv: string[]): Args {
  const args: Args = { command: argv[0] ?? "help", json: false, route: false, reroute: false, render: [], exportFab: false, preview: true, timeoutMs: 60_000 };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]!;
    const [flag, inline] = a.startsWith("--") && a.includes("=") ? [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a, undefined];
    const value = () => {
      const v = inline ?? argv[++i];
      if (v === undefined || v.startsWith("--")) throw new UsageError(`${flag} needs a value`);
      return v;
    };
    switch (flag) {
      case "--json":
        args.json = true;
        break;
      case "--route":
        args.route = true;
        break;
      case "--reroute":
        args.route = true;
        args.reroute = true;
        break;
      case "--render": {
        const views = value()
          .split(",")
          .map((v) => v.trim())
          .filter(Boolean);
        for (const v of views) if (!(VIEWS as readonly string[]).includes(v)) throw new UsageError(`--render: unknown view "${v}". Views: ${VIEWS.join(", ")}`);
        args.render = views as View[];
        break;
      }
      case "--out":
        args.out = value();
        break;
      case "--export": {
        const formats = value().split(",");
        for (const f of formats) if (f.trim() !== "fab") throw new UsageError(`--export: unknown format "${f}". PCBs export "fab"`);
        args.exportFab = true;
        break;
      }
      case "--no-preview":
        args.preview = false;
        break;
      case "--timeout": {
        const s = Number(value());
        if (!Number.isFinite(s) || s <= 0) throw new UsageError("--timeout: a number of seconds");
        args.timeoutMs = s * 1000;
        break;
      }
      case "-h":
      case "--help":
        args.command = "help";
        break;
      default:
        if (flag.startsWith("-")) throw new UsageError(`Unknown option ${flag}`);
        if (args.folder) throw new UsageError(`One design folder at a time (got ${args.folder} and ${flag})`);
        args.folder = flag;
    }
  }
  return args;
}

function readFiles(folder: string): PcbFiles {
  if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new UsageError(`${folder} isn't a folder`);
  const read = (name: string) => (existsSync(join(folder, name)) ? readFileSync(join(folder, name), "utf8") : undefined);
  const files: PcbFiles = { "circuit.js": read("circuit.js"), "layout.json": read("layout.json"), "params.json": read("params.json") };
  if (files["circuit.js"] === undefined) throw new UsageError(`${folder} has no circuit.js: is it a PCB design folder?`);
  const manifest = read("design.json");
  if (manifest) {
    try {
      const kind = (JSON.parse(manifest) as { kind?: string }).kind;
      if (kind !== undefined && kind !== "pcb") throw new UsageError(`${folder}'s design.json says "kind": "${kind}", not "pcb"`);
    } catch (e) {
      if (e instanceof UsageError) throw e;
    }
  }
  return files;
}

const f2 = (v: number) => (Math.round(v * 100) / 100).toFixed(2);

function where(c: Check): string {
  const at = c.at as { x?: number; y?: number; layer?: string } | undefined;
  if (!at || at.x === undefined || at.y === undefined) return "";
  return ` (${f2(at.x)}, ${f2(at.y)}${at.layer ? ` ${at.layer}` : ""})`;
}

function tryBuild(files: PcbFiles): { built: Built } | { error: BuildError; logs: string[] } {
  const logs: string[] = [];
  try {
    return { built: build(files, undefined, logs) };
  } catch (e) {
    return { error: e instanceof LayoutError ? layoutErrorToBuildError(e) : toBuildError(e), logs };
  }
}

function withoutRoutes(layout: Layout): Layout {
  return { ...layout, tracks: layout.tracks.filter((t) => t.locked), vias: layout.vias.filter((v) => v.locked) };
}

async function runBuild(args: Args): Promise<number> {
  if (!args.folder) throw new UsageError("Which design folder? otterflo-pcb build <folder>");
  const folder = resolve(args.folder);
  const name = basename(folder);
  const files = readFiles(folder);
  const out: Record<string, unknown> = { folder };
  const lines: string[] = [];
  const problems: string[] = [];

  let result = tryBuild(files);
  let routeResult: RouteResult | null = null;
  if (args.route && "built" in result) {
    const start = result.built;
    const layout = args.reroute ? withoutRoutes(start.layout) : start.layout;
    try {
      let built = start;
      if (args.reroute) {
        const text = serializeLayout(layout);
        const rebuilt = tryBuild({ ...files, "layout.json": text });
        if ("built" in rebuilt) built = rebuilt.built;
      }
      routeResult = route(built.board, built.layout, { timeoutMs: args.timeoutMs });
      const text = serializeLayout(routeResult.layout);
      writeFileSync(join(folder, "layout.json"), text);
      files["layout.json"] = text;
      result = tryBuild(files);
      const failed = routeResult.failed;
      lines.push(
        `route: ${routeResult.routed} connection${routeResult.routed === 1 ? "" : "s"} routed in ${(routeResult.ms / 1000).toFixed(1)}s${routeResult.timedOut ? " (stopped at the time limit)" : ""}; layout.json updated`,
      );
      if (failed.length) lines.push(`route: couldn't route ${failed.map((f) => `${f.net} ${f.from} to ${f.to}`).join("; ")}`);
      out.route = { routed: routeResult.routed, failed, ms: routeResult.ms, timedOut: routeResult.timedOut };
    } catch (e) {
      problems.push(`error route: ${(e as Error).message}`);
      out.route = { error: (e as Error).message };
    }
  }

  if ("error" in result) {
    const e = result.error;
    const loc = `${e.file}${e.line ? `:${e.line}${e.column ? `:${e.column}` : ""}` : ""}`;
    if (args.json) {
      console.log(JSON.stringify({ ...out, ok: false, error: e, logs: result.logs }, null, 2));
    } else {
      for (const l of result.logs) console.log(`log: ${l}`);
      console.log(`error ${loc}: ${e.message}`);
    }
    return 1;
  }

  const { built } = result;
  const { stats, checks } = built;
  const errors = checks.filter((c) => c.severity === "error").length;
  const warnings = checks.filter((c) => c.severity === "warning").length;
  lines.unshift(
    `${name}: ${stats.parts} parts (${stats.placed} placed), ${stats.nets} nets, ${stats.connections - stats.unrouted} of ${stats.connections} connections routed (${stats.routedPercent}%), board ${f2(built.board.width)} × ${f2(built.board.height)}mm, ${built.board.tracks.length} tracks, ${built.board.vias.length} vias`,
  );
  lines.push(`checks: ${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}`);
  for (const c of checks) lines.push(`${c.severity} ${c.id}${where(c)}: ${c.message}`);

  // Renders.
  const renders: string[] = [];
  if (args.render.length) {
    const dir = args.out ? resolve(args.out) : mkdtempSync(join(tmpdir(), `otterflo-pcb-${name.replace(/[^\w.-]+/g, "-")}-`));
    mkdirSync(dir, { recursive: true });
    for (const view of args.render) {
      try {
        const png = view === "schematic" ? renderSchematic(layoutSchematic(built.netlist)) : renderBoard(built.board, { view });
        const file = join(dir, `${view}.png`);
        writeFileSync(file, png);
        renders.push(file);
      } catch (e) {
        problems.push(`error render ${view}: ${(e as Error).message}`);
      }
    }
    if (renders.length) lines.push(`renders: ${renders.join(", ")}`);
    out.renders = renders;
  }

  // Fab files.
  if (args.exportFab) {
    try {
      const { files: fab } = exportFab(built.board, built.netlist, { name });
      const dir = join(folder, "fab");
      mkdirSync(dir, { recursive: true });
      const written: string[] = [];
      for (const [file, bytes] of Object.entries(fab)) {
        writeFileSync(join(dir, file), bytes);
        written.push(join(dir, file));
      }
      lines.push(`fab: ${written.length} files in ${dir}`);
      out.fab = written;
      if (errors) lines.push("fab: the board has errors: fix them before ordering");
    } catch (e) {
      problems.push(`error export: ${(e as Error).message}`);
    }
  }

  // The picture on the design's card and in Search, of the board as built (routed, with --route),
  // errors or not: the board as it stands beats a stale picture. Only a circuit that doesn't build
  // (above) keeps the preview it had.
  if (args.preview) {
    const file = join(folder, "preview.png");
    try {
      const png = renderPreview(built.board).png;
      // The same picture again isn't written: each write is a new version of the file in Otterflo.
      if (!samePicture(file, png)) writeFileSync(file, png);
      lines.push(`preview: ${file}`);
      out.preview = file;
    } catch (e) {
      problems.push(`error preview: ${(e as Error).message}`);
    }
  }

  if (args.json) {
    console.log(JSON.stringify({ ...out, ok: true, stats, checks, logs: built.logs, problems }, null, 2));
  } else {
    for (const l of built.logs) console.log(`log: ${l}`);
    for (const l of lines) console.log(l);
    for (const p of problems) console.log(p);
  }
  return errors || problems.length ? 1 : 0;
}

function listFootprints(): void {
  for (const f of FAMILIES) {
    console.log(`${f.pattern}\n  ${f.params}\n  e.g. ${f.examples.join(", ")}`);
  }
}

export async function main(argv: string[]): Promise<number> {
  try {
    const args = parseArgs(argv);
    switch (args.command) {
      case "build":
        return await runBuild(args);
      case "footprints":
        listFootprints();
        return 0;
      case "docs": {
        const p = readmePath();
        if (!p) {
          console.log("The reference is packages/pcb/README.md in the Otterflo repository.");
          return 0;
        }
        process.stdout.write(readFileSync(p, "utf8"));
        return 0;
      }
      case "help":
      case "--help":
      case "-h":
        process.stdout.write(HELP);
        return 0;
      default:
        throw new UsageError(`Unknown command "${args.command}"`);
    }
  } catch (e) {
    if (e instanceof UsageError) {
      console.error(`otterflo-pcb: ${e.message}\n\n${HELP}`);
      return 2;
    }
    console.error(`otterflo-pcb: ${(e as Error)?.stack ?? String(e)}`);
    return 1;
  }
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : "";
if (invoked && (invoked === fileURLToPath(import.meta.url) || /otterflo-pcb$|cli\.js$/.test(invoked))) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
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
