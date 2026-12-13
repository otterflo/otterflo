import { childrenOf, findChild, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import type { KindSaveState } from "./kind-files";
import type { KindDesign, KindRunner } from "./registry";

/*
 * A CAD model's or circuit board's picture (contracts: CAD and PCB designers, "Addendum:
 * previews"): `preview.png` at the design's top, 640 × 400 on a transparent background, drawn by
 * the kind's runtime (its `preview` op, in the design's sandbox) or by the agent's CLI on each
 * build. Designs' cards, Search's preview pane and Files Home show it (./preview-picture.tsx).
 *
 * While someone who can edit has the design open, KindView keeps it current: a few seconds after
 * the last change, once everything is saved, when the picture is missing or older than the
 * design's sources, it draws one and saves it. Plain TypeScript, outside React;
 * ./use-preview-refresh.ts wires it into KindView.
 */

export const PREVIEW_FILE = "preview.png";
export const PREVIEW_WIDTH = 640;
export const PREVIEW_HEIGHT = 400;
export const PREVIEW_MEDIA_TYPE = "image/png";
/** How long after the last change (once it is saved) the picture is drawn. */
export const PREVIEW_DELAY_MS = 3000;
/** The most a picture may weigh: a refresh never writes more, and cards never read more. */
export const MAX_PREVIEW_BYTES = 4 * 1024 * 1024;

/** Every PNG starts with these eight bytes. */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * The files a picture is drawn from: the kind's sources, and params.json when the design has one
 * (both kinds' builds read it; a board's is optional and not a Code tab).
 */
export function previewInputs(sourceFiles: readonly string[], files: KindDesign["files"]): string[] {
  const names = [...sourceFiles];
  const params = files["params.json"];
  if (!names.includes("params.json") && params && (params.nodeId || params.text)) names.push("params.json");
  return names;
}

/** The inputs' text, as one key: what a picture shows. */
export function previewKey(files: Readonly<Record<string, string>>): string {
  return JSON.stringify(Object.keys(files).sort().map((name) => [name, files[name]]));
}

/** The design as a refresh sees it. */
export interface PreviewState {
  /** The person can change the design. */
  canEdit: boolean;
  /** Every input is read at the tree's version and nothing waits to save: the text is storage's. */
  settled: boolean;
  /** The inputs' text by name (`previewInputs`). */
  files: Record<string, string>;
  /** `previewKey(files)`. */
  key: string;
  /** preview.png as the tree has it, or null. */
  preview: { version: number | null; updatedAt: string } | null;
  /** When the newest input last changed, by the tree's `updatedAt` (ms), or null when none is in the tree. */
  sourcesChangedAt: number | null;
}

/** preview.png at a design's top, as the tree has it (any case, as storage names go). */
export function previewNodeOf(state: TreeState, designId: string): TreeNode | null {
  const node = findChild(state, designId, PREVIEW_FILE);
  return node?.kind === "file" ? node : null;
}

/**
 * The design as a refresh sees it, from the tree and the open files (./kind-files.ts): the
 * inputs' text with the tree's times and versions for them and for preview.png.
 */
export function previewStateOf(input: {
  tree: TreeState;
  designId: string;
  files: KindDesign["files"];
  sourceFiles: readonly string[];
  canEdit: boolean;
  loaded: boolean;
  saveState: KindSaveState;
}): PreviewState {
  const { tree, designId, files } = input;
  const children = childrenOf(tree, designId);
  const texts: Record<string, string> = {};
  let sourcesChangedAt: number | null = null;
  // The text is the newest the tree has: a version someone saved is read, and this tab's own save has reached the tree.
  let inSync = true;
  for (const name of previewInputs(input.sourceFiles, files)) {
    const file = files[name];
    texts[name] = file?.text ?? "";
    const node = children.find((child) => child.kind === "file" && child.name === name);
    if (!node) continue;
    const at = Date.parse(node.updatedAt);
    if (Number.isFinite(at)) sourcesChangedAt = sourcesChangedAt === null ? at : Math.max(sourcesChangedAt, at);
    if (node.version != null && file?.version !== node.version) inSync = false;
  }
  const preview = previewNodeOf(tree, designId);
  return {
    canEdit: input.canEdit,
    settled: input.loaded && input.saveState === "saved" && inSync,
    files: texts,
    key: previewKey(texts),
    preview: preview ? { version: preview.version ?? null, updatedAt: preview.updatedAt } : null,
    sourcesChangedAt,
  };
}

/** This tab's last try at a picture. */
export interface PreviewAttempt {
  /** The text it drew (`previewKey`). */
  key: string;
  /** It drew and saved. */
  ok: boolean;
  /** preview.png's version after it: the one it wrote, or the one there was when it failed (null for none). */
  version: number | null;
}

/**
 * Whether preview.png needs drawing again: the staleness rule.
 * - The picture there now is the one this tab drew (same version): when the inputs' text differs
 *   from what it drew. Exact, whatever the clocks say.
 * - This tab's last try at this very text failed and the picture hasn't changed since: no. It
 *   would fail again; a change to the text tries again.
 * - Otherwise (someone else's picture, an agent's, or none): when there is none, or it is older
 *   than the newest input by the tree's `updatedAt`. Every node's `updatedAt` is the storage
 *   service's clock at its last change, so times compare across files; versions count per file
 *   and don't, and the tree drops content hashes on every change until its next full load.
 */
export function previewIsStale(state: Pick<PreviewState, "key" | "preview" | "sourcesChangedAt">, last: PreviewAttempt | null): boolean {
  const version = state.preview?.version ?? null;
  if (last && last.version === version) {
    if (last.ok) return state.key !== last.key;
    if (state.key === last.key) return false;
  }
  if (!state.preview) return true;
  if (state.sourcesChangedAt === null) return false;
  const pictured = Date.parse(state.preview.updatedAt);
  return !Number.isFinite(pictured) || state.sourcesChangedAt > pictured;
}

/** Whether to draw a picture now: the person can edit, it's all saved, and the picture is stale. */
export function shouldRefresh(state: PreviewState, last: PreviewAttempt | null): boolean {
  return state.canEdit && state.settled && previewIsStale(state, last);
}

/** The PNG a `preview` op answered, checked; an answer without one throws with the runtime's words when it said why. */
export function previewPng(result: unknown): Uint8Array {
  const answer = (result ?? {}) as { png?: unknown; ok?: unknown; error?: { message?: unknown } };
  const png = answer.png;
  if (png instanceof Uint8Array && png.length > PNG_SIGNATURE.length && PNG_SIGNATURE.every((byte, index) => png[index] === byte)) {
    if (png.length > MAX_PREVIEW_BYTES) throw new Error(`The preview is ${Math.round(png.length / 1024)} KB, over ${MAX_PREVIEW_BYTES / 1024 / 1024} MB.`);
    return png;
  }
  if (answer.ok === false && typeof answer.error?.message === "string") throw new Error(answer.error.message);
  throw new Error("The preview op didn't answer with a PNG.");
}

/** Draws the picture in the design's sandbox: `preview({ files, width, height }) → { png, width, height }`. */
export async function drawPreview(runner: KindRunner, files: Record<string, string>): Promise<Uint8Array> {
  return previewPng(await runner.run<unknown>("preview", { files, width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT }));
}

export interface PreviewRefreshDeps {
  /** Draws the picture (`drawPreview`); rejects when the design doesn't build. */
  draw(files: Record<string, string>): Promise<Uint8Array>;
  /** Saves it as preview.png at the design's top; resolves to the version written. Never says anything to the person. */
  save(png: Uint8Array): Promise<number>;
  /** Whether the person may still write, asked again just before saving. */
  canWrite(): boolean;
  /** The one line a failure leaves (the first only). */
  log(error: unknown): void;
}

/**
 * One open design's refresh: a countdown that starts over with every change and draws when it
 * ends, one drawing at a time. What it drew (or failed to) is remembered, so its own write never
 * starts another and a design that doesn't build isn't tried again until its text changes.
 */
export class PreviewRefresher {
  readonly delayMs: number;
  #deps: PreviewRefreshDeps;
  #state: PreviewState | null = null;
  #last: PreviewAttempt | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  /** What the countdown is for: the text and the tree's times when it started. */
  #waitingFor: string | null = null;
  #running = false;
  #logged = false;
  #disposed = false;

  constructor(deps: PreviewRefreshDeps, delayMs = PREVIEW_DELAY_MS) {
    this.#deps = deps;
    this.delayMs = delayMs;
  }

  /** The design as it is now: on every change to its text, its saving or the tree. */
  update(state: PreviewState): void {
    this.#state = state;
    this.#plan();
  }

  /** Waiting to draw. */
  get waiting(): boolean {
    return this.#timer !== null;
  }

  /** Drawing or saving. */
  get running(): boolean {
    return this.#running;
  }

  get last(): PreviewAttempt | null {
    return this.#last;
  }

  dispose(): void {
    this.#disposed = true;
    this.#cancel();
  }

  #cancel(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#waitingFor = null;
  }

  #plan(): void {
    if (this.#disposed || this.#running) return;
    const state = this.#state;
    if (!state || !shouldRefresh(state, this.#last)) {
      this.#cancel();
      return;
    }
    // The same design as when the countdown started: let it run. A change starts it over.
    const signature = `${state.key}\n${state.sourcesChangedAt}\n${state.preview?.version ?? "-"}\n${state.preview?.updatedAt ?? "-"}`;
    if (this.#timer !== null && signature === this.#waitingFor) return;
    this.#cancel();
    this.#waitingFor = signature;
    this.#timer = setTimeout(() => void this.#run(), this.delayMs);
  }

  async #run(): Promise<void> {
    this.#timer = null;
    this.#waitingFor = null;
    const state = this.#state;
    if (this.#disposed || this.#running || !state || !shouldRefresh(state, this.#last)) return;
    this.#running = true;
    const key = state.key;
    let attempt: PreviewAttempt = { key, ok: false, version: state.preview?.version ?? null };
    try {
      const png = await this.#deps.draw(state.files);
      // Closed meanwhile, or no longer theirs to change: nothing is written.
      if (!this.#disposed && this.#deps.canWrite()) attempt = { key, ok: true, version: await this.#deps.save(png) };
    } catch (error) {
      if (!this.#logged) {
        this.#logged = true;
        this.#deps.log(error);
      }
    } finally {
      this.#running = false;
    }
    this.#last = attempt;
    this.#plan();
  }
}
