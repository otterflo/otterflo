import { build, evaluate, type PcbFiles } from "./evaluate.js";
import { LayoutError, layoutErrorToBuildError, serializeLayout } from "./layout.js";
import { exportFab, previewSize, renderPreview, route } from "./outputs.js";
import { toBuildError } from "./source.js";
import type { BuildError, Layout, PcbResult } from "./types.js";

/*
 * What the design's sandbox runs (contracts: "Running a model or circuit"): `ops` by name, each
 * taking the design's files. The web app never calls these in its own origin with a person's
 * files; the gallery does, with ours.
 */

export interface RuntimeContext {
  log(...args: unknown[]): void;
  assets: Record<string, ArrayBuffer>;
}

/** A build error as a thrown Error, for ops that return something other than a PcbResult. */
export class PcbBuildError extends Error {
  error: BuildError;
  constructor(error: BuildError) {
    super(`${error.file}${error.line ? `:${error.line}` : ""}: ${error.message}`);
    this.name = "PcbBuildError";
    this.error = error;
  }
}

function filesOf(input: unknown): PcbFiles {
  const files = (input as { files?: unknown })?.files;
  if (!files || typeof files !== "object") throw new Error('Pass { files: { "circuit.js": …, "layout.json": … } }');
  return files as PcbFiles;
}

function buildOrThrow(files: PcbFiles, ctx?: RuntimeContext) {
  try {
    return build(files, ctx?.log);
  } catch (e) {
    throw new PcbBuildError(e instanceof LayoutError ? layoutErrorToBuildError(e) : toBuildError(e));
  }
}

export interface RouteInput {
  files: PcbFiles;
  nets?: string[];
  timeoutMs?: number;
}

export interface RouteOutput {
  /** layout.json with the new tracks and vias. */
  layout: Layout;
  /** The same, as the text to write. */
  text: string;
  routed: number;
  failed: { net: string; from: string; to: string }[];
  ms: number;
  timedOut: boolean;
}

export interface PreviewInput {
  files: PcbFiles;
  /** Pixels, 1 to 2048. Default 640. */
  width?: number;
  /** Pixels, 1 to 2048. Default 400. */
  height?: number;
}

export interface PreviewOutput {
  /** preview.png's bytes: an 8-bit RGBA PNG, transparent around the board. */
  png: Uint8Array;
  width: number;
  height: number;
}

export const ops = {
  /** Builds the circuit and the board: a PcbResult (never throws for a build error). */
  evaluate(input: { files: PcbFiles }, ctx?: RuntimeContext): PcbResult {
    return evaluate(filesOf(input), ctx?.log);
  },

  /** Routes the unrouted connections (all nets, or `nets`). */
  route(input: RouteInput, ctx?: RuntimeContext): RouteOutput {
    const files = filesOf(input);
    const built = buildOrThrow(files, ctx);
    const result = route(built.board, built.layout, { nets: input.nets, timeoutMs: input.timeoutMs ?? 15_000 });
    return { layout: result.layout, text: serializeLayout(result.layout), routed: result.routed, failed: result.failed, ms: result.ms, timedOut: result.timedOut };
  },

  /**
   * The design's preview.png: the board from above, top over bottom, fitted into `width` × `height`
   * with an 8% margin, transparent around it; no ratsnest, no unplaced parts. A circuit that
   * doesn't build throws its PcbBuildError, as route and export do.
   */
  preview(input: PreviewInput, ctx?: RuntimeContext): PreviewOutput {
    const files = filesOf(input);
    const size = previewSize({ width: input.width, height: input.height });
    const built = buildOrThrow(files, ctx);
    return renderPreview(built.board, size);
  },

  /** The fab files: Gerbers, drill files, BOM, positions and a zip of them. */
  export(input: { files: PcbFiles; format?: "fab"; name?: string }, ctx?: RuntimeContext): { files: Record<string, Uint8Array> } {
    if (input.format !== undefined && input.format !== "fab") throw new Error(`Unknown export format "${String(input.format)}": PCBs export "fab"`);
    const built = buildOrThrow(filesOf(input), ctx);
    return exportFab(built.board, built.netlist, { name: input.name });
  },
} satisfies Record<string, (input: never, ctx: RuntimeContext) => unknown>;

export type PcbOps = typeof ops;
export { evaluate };
