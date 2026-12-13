// design.json (contracts/design.md, "design.json"): read forgivingly, merged on write.
import { isArtboardFileName } from "./files.js";
import { isArtboardId, isBindingId } from "./ids.js";
import type { Binding, DesignKindName, DesignManifest } from "./types.js";

const SHAPES = new Set(["value", "bars", "line", "table"]);
const REFRESH = new Set(["manual", "hourly", "daily"]);

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** A binding as stored, if it has what a binding needs; its other keys are kept. */
function readBinding(value: unknown): Binding | null {
  if (!isObject(value)) return null;
  if (typeof value.source !== "string" || typeof value.sql !== "string" || !SHAPES.has(value.shape as string)) return null;
  if (!isObject(value.fields) || typeof value.fields.value !== "string") return null;
  return { ...value, refresh: REFRESH.has(value.refresh as string) ? value.refresh : "manual" } as unknown as Binding;
}

/** The kinds of design this build knows (contracts/design.md, "Kinds"). */
export const DESIGN_KINDS: readonly DesignKindName[] = ["ui", "cad", "pcb"];

/**
 * What a manifest says the design is: its `kind`, `ui` when it has none, or `unknown` for a kind
 * this build doesn't know (written by a newer Otterflo, or by hand). An unknown kind never opens
 * as HTML artboards.
 */
export function manifestKind(manifest: Pick<DesignManifest, "kind"> | null | undefined): DesignKindName | "unknown" {
  const kind = manifest?.kind;
  if (kind === undefined) return "ui";
  return (DESIGN_KINDS as readonly string[]).includes(kind) ? (kind as DesignKindName) : "unknown";
}

/** A new CAD model's or circuit board's manifest: `{ "kind": "cad", "units": "mm" }` as written. */
export function kindManifest(kind: Exclude<DesignKindName, "ui">): DesignManifest {
  return { format: 1, order: [], bindings: {}, kind, units: "mm" };
}

/** An empty manifest: what a legacy `.design` folder without `design.json` opens as. */
export function emptyManifest(): DesignManifest {
  return { format: 1, order: [], bindings: {} };
}

/** `files` as stored: artboard ids to file names in `artboards/` (no `/`, ending in `.html`). */
function readFiles(value: unknown): Record<string, string> | null {
  if (!isObject(value)) return null;
  const files: Record<string, string> = {};
  for (const [id, name] of Object.entries(value)) {
    if (isArtboardId(id) && typeof name === "string" && name.length <= 255 && isArtboardFileName(name)) files[id] = name;
  }
  return files;
}

/**
 * The manifest, read forgivingly: text that isn't a JSON object reads as an empty manifest,
 * `order` keeps the artboard ids it can (once each), and `bindings` the bindings it can. Unknown
 * keys are kept as they are.
 */
export function parseManifest(text: string | null | undefined): DesignManifest {
  let raw: unknown;
  try {
    raw = text ? JSON.parse(text) : null;
  } catch {
    raw = null;
  }
  if (!isObject(raw)) return emptyManifest();
  const { format: _format, order, files, brandKit, template, bindings, kind, ...rest } = raw;
  const manifest: DesignManifest = { ...rest, format: 1, order: [], bindings: {} };
  // A kind is kept as written; one that isn't a string still reads as a kind (an unknown one), never as none.
  if (typeof kind === "string") manifest.kind = kind;
  else if (kind !== undefined && kind !== null) manifest.kind = JSON.stringify(kind);
  if (Array.isArray(order)) manifest.order = [...new Set(order.filter(isArtboardId))];
  const named = readFiles(files);
  if (named) manifest.files = named;
  if (typeof brandKit === "string" && brandKit.startsWith("/")) manifest.brandKit = brandKit;
  else if (brandKit === null) manifest.brandKit = null;
  if (typeof template === "string") manifest.template = template;
  else if (template === null) manifest.template = null;
  if (isObject(bindings)) {
    for (const [id, value] of Object.entries(bindings)) {
      const binding = readBinding(value);
      if (isBindingId(id) && binding) manifest.bindings[id] = binding;
    }
  }
  return manifest;
}

/**
 * The manifest as `design.json` holds it: two-space JSON, known keys first. A CAD model's or a
 * circuit board's (any `kind` but `ui`) leads with its kind and leaves out what it doesn't use:
 * `{ "kind": "cad", "units": "mm" }`.
 */
export function serializeManifest(manifest: DesignManifest): string {
  const { format: _format, order, files, brandKit, template, bindings, kind, ...rest } = manifest;
  if (kind !== undefined && manifestKind(manifest) !== "ui") {
    const out: Record<string, unknown> = { kind };
    if (order.length) out.order = order;
    if (files && Object.keys(files).length) out.files = files;
    if (brandKit !== undefined) out.brandKit = brandKit;
    if (template !== undefined) out.template = template;
    if (bindings && Object.keys(bindings).length) out.bindings = bindings;
    return `${JSON.stringify({ ...out, ...rest }, null, 2)}\n`;
  }
  const out: Record<string, unknown> = { format: 1, ...(kind !== undefined ? { kind } : {}), order };
  if (files && Object.keys(files).length) out.files = files;
  if (brandKit !== undefined) out.brandKit = brandKit;
  if (template !== undefined) out.template = template;
  out.bindings = bindings ?? {};
  return `${JSON.stringify({ ...out, ...rest }, null, 2)}\n`;
}

/**
 * `files` merged by id: an entry the writer changed (or, without `ancestor`, any it has) takes the
 * writer's name; one it removed stays removed; the rest keep `base`'s, so a rename recorded since
 * the writer read the manifest isn't undone.
 */
function mergeFiles(base: DesignManifest, mine: DesignManifest, ancestor?: DesignManifest): Record<string, string> | undefined {
  if (!base.files && !mine.files) return undefined;
  const files: Record<string, string> = { ...base.files };
  for (const id of Object.keys(ancestor?.files ?? {})) if (!(id in (mine.files ?? {}))) delete files[id];
  for (const [id, name] of Object.entries(mine.files ?? {})) {
    if (!ancestor || ancestor.files?.[id] !== name) files[id] = name;
  }
  return files;
}

/**
 * Merges a write (`mine`) onto the manifest as it is now (`base`): `order` takes the writer's
 * order, adding ids it didn't know; `bindings` and `files` merge by id; other keys take the
 * writer's value and keep the ones only `base` has. With `ancestor`, the manifest `mine` was made
 * from, what the writer removed (an artboard from `order`, a binding, a key) stays removed.
 */
export function mergeManifest(base: DesignManifest, mine: DesignManifest, ancestor?: DesignManifest): DesignManifest {
  const removedIds = new Set(ancestor ? ancestor.order.filter((id) => !mine.order.includes(id)) : []);
  const order = [...mine.order, ...base.order.filter((id) => !mine.order.includes(id) && !removedIds.has(id))];

  const bindings: Record<string, Binding> = { ...base.bindings };
  for (const id of Object.keys(ancestor?.bindings ?? {})) if (!(id in mine.bindings)) delete bindings[id];
  Object.assign(bindings, mine.bindings);

  const merged: DesignManifest = { ...base, ...mine, format: 1, order: [...new Set(order)], bindings };
  const files = mergeFiles(base, mine, ancestor);
  if (files) merged.files = files;
  else delete merged.files;
  if (ancestor) {
    for (const key of Object.keys(ancestor)) {
      if (key !== "format" && key !== "order" && key !== "bindings" && key !== "files" && !(key in mine)) delete merged[key];
    }
  }
  return merged;
}
