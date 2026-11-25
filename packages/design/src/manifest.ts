// design.json (contracts/design.md, "design.json"): read forgivingly, merged on write.
import { isArtboardId, isBindingId } from "./ids.js";
import type { Binding, DesignManifest } from "./types.js";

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

/** An empty manifest: what a `.design` folder without `design.json` opens as. */
export function emptyManifest(): DesignManifest {
  return { format: 1, order: [], bindings: {} };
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
  const { format: _format, order, brandKit, template, bindings, ...rest } = raw;
  const manifest: DesignManifest = { ...rest, format: 1, order: [], bindings: {} };
  if (Array.isArray(order)) manifest.order = [...new Set(order.filter(isArtboardId))];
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

/** The manifest as `design.json` holds it: two-space JSON, known keys first. */
export function serializeManifest(manifest: DesignManifest): string {
  const { format: _format, order, brandKit, template, bindings, ...rest } = manifest;
  const out: Record<string, unknown> = { format: 1, order };
  if (brandKit !== undefined) out.brandKit = brandKit;
  if (template !== undefined) out.template = template;
  out.bindings = bindings ?? {};
  return `${JSON.stringify({ ...out, ...rest }, null, 2)}\n`;
}

/**
 * Merges a write (`mine`) onto the manifest as it is now (`base`): `order` takes the writer's
 * order, adding ids it didn't know; `bindings` merge by id; other keys take the writer's value
 * and keep the ones only `base` has. With `ancestor`, the manifest `mine` was made from, what the
 * writer removed (an artboard from `order`, a binding, a key) stays removed.
 */
export function mergeManifest(base: DesignManifest, mine: DesignManifest, ancestor?: DesignManifest): DesignManifest {
  const removedIds = new Set(ancestor ? ancestor.order.filter((id) => !mine.order.includes(id)) : []);
  const order = [...mine.order, ...base.order.filter((id) => !mine.order.includes(id) && !removedIds.has(id))];

  const bindings: Record<string, Binding> = { ...base.bindings };
  for (const id of Object.keys(ancestor?.bindings ?? {})) if (!(id in mine.bindings)) delete bindings[id];
  Object.assign(bindings, mine.bindings);

  const merged: DesignManifest = { ...base, ...mine, format: 1, order: [...new Set(order)], bindings };
  if (ancestor) {
    for (const key of Object.keys(ancestor)) {
      if (key !== "format" && key !== "order" && key !== "bindings" && !(key in mine)) delete merged[key];
    }
  }
  return merged;
}
