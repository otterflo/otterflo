// The shapes of contracts/design.md, shared by the product API (Node) and the web app (browser).

/** What a layer is, read from its element (contracts/design.md, "Layer kinds"). Never stored. */
export type LayerKind = "artboard" | "text" | "image" | "vector" | "frame" | "shape";

/** A run of text inside an element. */
export interface ParsedText {
  type: "text";
  text: string;
}

/** One element of an artboard. */
export interface ParsedNode {
  type: "element";
  /** `data-oid`: 6 characters (8 for the root, the artboard's id), unique within the artboard. */
  oid: string;
  /** The tag, as HTML or SVG spells it (`div`, `linearGradient`). */
  tag: string;
  kind: LayerKind;
  /** `data-name`, or null when the element has none. */
  name: string | null;
  /** What the Layers panel shows: `name`, or one made from the element ("Image", its first words). */
  label: string;
  /** `data-bind`: the binding this element shows (never on the root). */
  bind: string | null;
  /**
   * Every other attribute kept (`src`, `alt`, SVG presentation attributes…), by name. Not
   * `data-oid`, `data-name`, `data-bind`, `style` or the root's own (`data-artboard`,
   * `data-preset`, `data-x`, `data-y`): those have fields of their own.
   */
  attrs: Record<string, string>;
  /** The inline style, property → value, in the order written. */
  styles: Record<string, string>;
  children: ParsedChild[];
}

export type ParsedChild = ParsedNode | ParsedText;

/**
 * An artboard, parsed (and sanitized). `id`, `name`, `preset`, `x` and `y` are the root's and are
 * what `serializeArtboard` writes for it; `root.oid` and `root.name` mirror `id` and `name`.
 */
export interface ParsedArtboard {
  id: string;
  name: string | null;
  preset: string | null;
  x: number;
  y: number;
  /** The root's `width` in px; null when it isn't a px length. */
  width: number | null;
  /** The root's `height` in px; null for `auto` (it hugs its content) or any other value. */
  height: number | null;
  root: ParsedNode;
  /** Elements in the artboard, the root included. */
  elementCount: number;
}

/** Something the sanitizer took out (contracts/design.md, "What an artboard may hold"). */
export interface Removal {
  what: "element" | "attribute" | "style" | "url";
  /** The element's tag, the attribute's name, the style property, or the URL. */
  name: string;
  /** The element it was on (or the dropped element's own id), when it had one. */
  oid?: string;
}

/** An edit to one artboard. Operations name elements by `data-oid` (contracts/design.md, "Editing"). */
export type DesignOp =
  /** `index`: among the parent's elements; default the end. */
  | { op: "insert"; parent: string; index?: number; html: string }
  | { op: "replace"; oid: string; html: string }
  /** `null` removes the property. */
  | { op: "styles"; oid: string; styles: Record<string, string | null> }
  | { op: "text"; oid: string; text: string }
  | {
      op: "attrs";
      oid: string;
      attrs: { name?: string | null; bind?: string | null; x?: number; y?: number; preset?: string | null; alt?: string; src?: string };
    }
  | { op: "delete"; oids: string[] }
  /** `index`: among the parent's elements once the moved ones are taken out; default the end. */
  | { op: "move"; oids: string[]; parent: string; index?: number }
  /** Each copy goes right after its original. */
  | { op: "duplicate"; oids: string[] };

export interface ApplyOpsResult {
  /** Sanitized and serialized. */
  html: string;
  /** Oids of new elements, in order. */
  created: string[];
  /** Oids the operations named that weren't there (those operations were skipped). */
  missing: string[];
  /** What the sanitizer took out of the new HTML, styles and attributes. */
  removed: Removal[];
}

/** How a binding draws its rows (contracts/design.md, "Live data"). */
export type BindingShape = "value" | "bars" | "line" | "table";

export interface BindingFormat {
  style: "number" | "currency" | "percent";
  currency?: string;
  compact?: boolean;
  digits?: number;
}

/** How often a binding's query runs again. */
export type BindingRefresh = "manual" | "hourly" | "daily";

/** A query on a data source that feeds elements through `data-bind`. The file holds the query, never values. */
export interface Binding {
  /** The source's id. */
  source: string;
  /** One SELECT. */
  sql: string;
  shape: BindingShape;
  /** Column names. */
  fields: { label?: string; value: string };
  format?: BindingFormat;
  /** `parseManifest` reads a binding without one as `manual`. */
  refresh: BindingRefresh;
  title?: string;
}

/** One binding's answer from `POST /v1/workspaces/:id/designs/:nodeId/data`. */
export interface BindingResult {
  id: string;
  status: "ok" | "masked" | "hidden" | "error";
  columns: Array<{ name: string; access: string }>;
  /** At most 200. */
  rows: Array<Record<string, unknown>>;
  refreshedAt: string | null;
  ms: number;
  error?: string;
}

/**
 * What a design is (contracts/design.md, "Kinds"): `ui`, the HTML artboards (also what a design
 * without `kind` is), `cad`, a CAD model (model.js and params.json), or `pcb`, a circuit board
 * (circuit.js and layout.json).
 */
export type DesignKindName = "ui" | "cad" | "pcb";

/** `design.json`, read forgivingly. Unknown keys are kept as they are on every write. */
export interface DesignManifest {
  format: 1;
  /**
   * What the design is; missing means `ui`. A kind this build doesn't know is kept as written, so
   * the design opens as an unknown kind (never as HTML artboards) and is written back unchanged.
   */
  kind?: DesignKindName | (string & {});
  /** Artboard ids in the Artboards panel's order. */
  order: string[];
  /**
   * Each artboard's file in `artboards/`, by its id: `{ "k3f9x2ab": "instagram-post.html" }`
   * (contracts/design.md, "Marked by design.json"). Missing for designs whose files are still `<id>.html`.
   */
  files?: Record<string, string>;
  /** The brand kit's folder; null or missing means `/General/Company/brand`. */
  brandKit?: string | null;
  /** The template the design started from. */
  template?: string | null;
  /** By binding id (6 characters, `[a-z0-9]`). */
  bindings: Record<string, Binding>;
  [key: string]: unknown;
}

export type BrandColorRole = "primary" | "accent" | "text" | "background" | "muted";

export interface BrandColor {
  id: string;
  name: string;
  /** A CSS color: `#RRGGBB` and the like, or `rgb()`/`hsl()`. */
  value: string;
  role?: BrandColorRole;
}

export interface BrandFont {
  id: string;
  name: string;
  family: string;
  weight?: number;
  sizes?: number[];
  /** Font files, as paths inside the kit folder. */
  files?: string[];
}

export interface BrandRadius {
  id: string;
  name: string;
  /** In px. */
  value: number;
}

/** A brand kit's `tokens.json` (contracts/design.md, "The brand kit"). */
export interface BrandKit {
  format: 1;
  name: string;
  colors: BrandColor[];
  fonts: BrandFont[];
  radii: BrandRadius[];
  /** Paths inside the kit folder. */
  logos: string[];
}

/** A check that warns and never blocks. `suggestion` is the nearest kit color, or the kit font for that text's role, as a `var(--brand-…)`. */
export interface BrandWarning {
  kind: "off-brand-color" | "off-brand-font";
  oid: string;
  value: string;
  suggestion: string;
}

/** A preset size an artboard can be made from. */
export interface Preset {
  id: string;
  name: string;
  width: number;
  height: number;
}

/** A starting design (contracts/design.md, "Making a design"). */
export interface Template {
  id: string;
  name: string;
  description: string;
  /** The presets of its artboards, in order. */
  presets: string[];
}

/** One artboard `makeTemplate` made: its file is `artboards/<id>.html`. */
export interface TemplateArtboard {
  id: string;
  name: string;
  preset: string;
  width: number;
  height: number;
  html: string;
}

/** What `makeTemplate` makes: the artboards, and the kit files to copy into `assets/` (the logo). */
export interface MadeTemplate {
  artboards: TemplateArtboard[];
  /** `name` in the design's `assets/`, copied from `kitFile`, a path inside the kit folder. */
  assets: Array<{ name: string; kitFile: string }>;
}
