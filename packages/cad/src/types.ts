/*
 * The shapes a CAD model's run hands back (contracts: CAD and PCB designers, section 2). The PCB
 * package has the same Check and BuildError, field for field, so one Checks list reads both.
 */

export type Severity = "error" | "warning" | "info";

/** Where a check points: a part, a point in millimeters, or both. */
export type CheckAt = { part?: string; point?: [number, number, number] };

export type Check = {
  /** Stable for the same problem in the same place, so a list can keep its selection across rebuilds. */
  id: string;
  severity: Severity;
  message: string;
  at?: CheckAt;
};

export type BuildError = {
  message: string;
  /** 1-based, in `file`. */
  line?: number;
  /** 1-based. */
  column?: number;
  file: string;
};

export type PartMesh = {
  /** x, y, z per vertex, millimeters, Z up. One vertex per position: the mesh is closed when the part is. */
  positions: Float32Array;
  /** Three vertex indices per triangle, counterclockwise seen from outside. */
  indices: Uint32Array;
};

export type CadPart = { name: string; color: string; mesh: PartMesh };

export type Bounds = { min: number[]; max: number[] };

export type CadStats = {
  bbox: Bounds;
  /** Cubic millimeters. */
  volume: number;
  /** Square millimeters. */
  area: number;
  triangles: number;
  watertight: boolean;
};

export type CadResult =
  | { ok: true; parts: CadPart[]; stats: CadStats; checks: Check[]; logs: string[] }
  | { ok: false; error: BuildError; logs: string[] };

/** One named parameter in params.json. `model` receives `params.<name>` as the plain `value`. */
export type ParamSpec = {
  value: number | boolean | string;
  min?: number;
  max?: number;
  step?: number;
  unit?: "mm" | "deg" | "";
  label?: string;
  options?: (string | number)[];
};

export type ParamsFile = Record<string, ParamSpec>;

export type ExportFormat = "stl" | "3mf" | "glb";

export type ExportResult = { name: string; bytes: Uint8Array };

/** What the runtime's ops get besides their input (the same for every kind). */
export type RuntimeContext = {
  log(...args: unknown[]): void;
  /** Files the sandbox can't fetch itself. CAD reads the geometry kernel's bytes from `assets[KERNEL_WASM]`. */
  assets: Record<string, ArrayBuffer>;
};

/** The files a model is built from, by name. */
export type ModelFiles = { "model.js"?: string; "params.json"?: string; [name: string]: string | undefined };
