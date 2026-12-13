import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyTree, loadTree, type TreeNode } from "@/lib/tree/tree-state";
import {
  drawPreview,
  MAX_PREVIEW_BYTES,
  PREVIEW_DELAY_MS,
  PREVIEW_HEIGHT,
  PREVIEW_WIDTH,
  PreviewRefresher,
  previewInputs,
  previewIsStale,
  previewKey,
  previewPng,
  previewStateOf,
  shouldRefresh,
  type PreviewAttempt,
  type PreviewRefreshDeps,
  type PreviewState,
} from "../preview-refresh";
import { fakeRunner } from "../runner";
import { makePng, pngRows } from "./png";

const T0 = Date.parse("2026-12-13T10:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

/** The design as a refresh sees it: settled, editable, its sources last changed at T0, no picture yet. */
function stateOf(files: Record<string, string>, extra: Partial<Omit<PreviewState, "files" | "key">> = {}): PreviewState {
  return { canEdit: true, settled: true, files, key: previewKey(files), preview: null, sourcesChangedAt: T0, ...extra };
}

const pictured = (version: number, at: number) => ({ preview: { version, updatedAt: iso(at) } });

describe("the staleness rule", () => {
  const files = { "model.js": "export default () => cad.box({ size: [10, 10, 10] })", "params.json": "{}" };
  const key = previewKey(files);

  it("draws a design with no preview.png", () => {
    expect(previewIsStale(stateOf(files), null)).toBe(true);
  });

  it("draws again when a source changed after the picture, by the tree's modified times", () => {
    expect(previewIsStale(stateOf(files, { ...pictured(3, T0 - 1), sourcesChangedAt: T0 }), null)).toBe(true);
    expect(previewIsStale(stateOf(files, { ...pictured(3, T0 + 1), sourcesChangedAt: T0 }), null)).toBe(false);
    // Written at the same moment as the sources (one sync): current.
    expect(previewIsStale(stateOf(files, { ...pictured(3, T0), sourcesChangedAt: T0 }), null)).toBe(false);
    // No source in the tree yet: nothing to be older than.
    expect(previewIsStale(stateOf(files, { ...pictured(3, T0), sourcesChangedAt: null }), null)).toBe(false);
    // A time that doesn't read: drawn again.
    expect(previewIsStale(stateOf(files, { preview: { version: 3, updatedAt: "not a time" } }), null)).toBe(true);
  });

  it("knows its own picture by its text, whatever the clocks say", () => {
    const mine: PreviewAttempt = { key, ok: true, version: 4 };
    // The tree says the sources are newer (a save that landed while it drew): the text is what it drew.
    expect(previewIsStale(stateOf(files, { ...pictured(4, T0 - 5000), sourcesChangedAt: T0 }), mine)).toBe(false);
    // The tree says the picture is newer, but the text moved on while it drew: drawn again.
    const moved = { ...files, "params.json": '{"width":{"value":60}}' };
    expect(previewIsStale(stateOf(moved, { ...pictured(4, T0 + 5000), sourcesChangedAt: T0 }), mine)).toBe(true);
  });

  it("doesn't try a text again after it failed, until the text changes", () => {
    const failed: PreviewAttempt = { key, ok: false, version: null };
    expect(previewIsStale(stateOf(files), failed)).toBe(false);
    expect(previewIsStale(stateOf({ ...files, "model.js": "fixed" }), failed)).toBe(true);
  });

  it("goes by the times for someone else's picture, an agent's or another tab's", () => {
    const mine: PreviewAttempt = { key, ok: true, version: 4 };
    const theirs = { ...files, "model.js": "changed by an agent" };
    // Their CLI wrote v5 after its build: current, though it isn't this tab's text.
    expect(previewIsStale(stateOf(theirs, { ...pictured(5, T0 + 10), sourcesChangedAt: T0 }), mine)).toBe(false);
    // Someone deleted it: drawn again.
    expect(previewIsStale(stateOf(files), mine)).toBe(true);
  });

  it("is only acted on by someone who can edit, once everything is saved", () => {
    expect(shouldRefresh(stateOf(files), null)).toBe(true);
    expect(shouldRefresh(stateOf(files, { canEdit: false }), null)).toBe(false);
    expect(shouldRefresh(stateOf(files, { settled: false }), null)).toBe(false);
  });
});

describe("what a picture is drawn from", () => {
  it("is the kind's sources, and params.json when the design has one", () => {
    const file = (text: string, nodeId: string | null = "n") => ({ nodeId, text, version: 1 });
    expect(previewInputs(["model.js", "params.json"], { "model.js": file("m"), "params.json": file("{}") })).toEqual(["model.js", "params.json"]);
    expect(previewInputs(["circuit.js", "layout.json"], { "circuit.js": file("c"), "layout.json": file("{}") })).toEqual(["circuit.js", "layout.json"]);
    expect(previewInputs(["circuit.js", "layout.json"], { "circuit.js": file("c"), "layout.json": file("{}"), "params.json": file("{}") })).toEqual(["circuit.js", "layout.json", "params.json"]);
    expect(previewInputs(["circuit.js", "layout.json"], { "circuit.js": file("c"), "params.json": file("", null) })).toEqual(["circuit.js", "layout.json"]);
  });

  it("keys the same text the same way, whatever the order", () => {
    expect(previewKey({ "a.js": "1", "b.json": "2" })).toBe(previewKey({ "b.json": "2", "a.js": "1" }));
    expect(previewKey({ "a.js": "1" })).not.toBe(previewKey({ "a.js": "2" }));
  });
});

describe("the design as a refresh sees it", () => {
  const by = { userId: "u-alex", name: "Alex Morgan", agent: null, runId: null };
  const node = (id: string, name: string, parentId: string | null, extra: Partial<TreeNode> = {}): TreeNode => ({
    id,
    parentId,
    rootId: "r-hw",
    kind: "file",
    name,
    path: "",
    version: 1,
    updatedAt: iso(T0),
    updatedBy: by,
    ...extra,
  });
  const tree = (nodes: TreeNode[]) =>
    loadTree(emptyTree, {
      full: true,
      cursor: "1",
      removed: [],
      nodes: [node("r-hw", "Hardware", null, { kind: "folder", version: null }), node("d-bracket", "Bracket", "r-hw", { kind: "folder", version: null }), ...nodes],
    });
  const open = { "model.js": { nodeId: "n-model", text: "model", version: 3 }, "params.json": { nodeId: "n-params", text: "{}", version: 2 } };
  const input = (nodes: TreeNode[], extra: Partial<Parameters<typeof previewStateOf>[0]> = {}) =>
    previewStateOf({ tree: tree(nodes), designId: "d-bracket", files: open, sourceFiles: ["model.js", "params.json"], canEdit: true, loaded: true, saveState: "saved", ...extra });

  it("reads the newest source's time and preview.png from the tree", () => {
    const state = input([
      node("n-model", "model.js", "d-bracket", { version: 3, updatedAt: iso(T0 + 2000) }),
      node("n-params", "params.json", "d-bracket", { version: 2, updatedAt: iso(T0 + 5000) }),
      node("n-preview", "Preview.PNG", "d-bracket", { version: 7, updatedAt: iso(T0 + 1000), mediaType: "image/png" }),
      // Exports aren't sources, and a picture in a folder below isn't the design's.
      node("n-stl", "model.js.stl", "d-bracket", { updatedAt: iso(T0 + 9000) }),
    ]);
    expect(state.files).toEqual({ "model.js": "model", "params.json": "{}" });
    expect(state.key).toBe(previewKey({ "model.js": "model", "params.json": "{}" }));
    expect(state.sourcesChangedAt).toBe(T0 + 5000);
    expect(state.preview).toEqual({ version: 7, updatedAt: iso(T0 + 1000) });
    expect(state.settled).toBe(true);
    expect(previewIsStale(state, null)).toBe(true);
  });

  it("is settled only when everything is read at the tree's version and saved", () => {
    const nodes = [node("n-model", "model.js", "d-bracket", { version: 3 }), node("n-params", "params.json", "d-bracket", { version: 2 })];
    expect(input(nodes).settled).toBe(true);
    expect(input(nodes, { saveState: "saving" }).settled).toBe(false);
    expect(input(nodes, { saveState: "unsaved" }).settled).toBe(false);
    expect(input(nodes, { loaded: false }).settled).toBe(false);
    // Someone saved model.js v4; this tab still has v3's text.
    expect(input([node("n-model", "model.js", "d-bracket", { version: 4 }), nodes[1]!]).settled).toBe(false);
    expect(input(nodes, { canEdit: false }).canEdit).toBe(false);
  });
});

describe("the preview op's answer", () => {
  it("is a real PNG", async () => {
    const png = makePng(16, 10);
    expect(previewPng({ png, width: 16, height: 10 })).toBe(png);
    // The helper's PNG holds what it says: its IDAT inflates to 10 rows of 1 + 16 × 4 bytes.
    const idat = png.subarray(8 + 25 + 8, png.length - 12 - 4);
    const inflated = await new Response(new Blob([idat as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer();
    expect(new Uint8Array(inflated)).toEqual(pngRows(16, 10));
  });

  it("refuses anything else, with the runtime's words when it said why", () => {
    expect(() => previewPng({ png: new TextEncoder().encode("<svg/>") })).toThrow("didn't answer with a PNG");
    expect(() => previewPng({ png: [137, 80, 78, 71] })).toThrow("didn't answer with a PNG");
    expect(() => previewPng(undefined)).toThrow("didn't answer with a PNG");
    expect(() => previewPng({ ok: false, error: { message: "model.js:3: cad.box takes size: [x, y, z]." } })).toThrow("cad.box takes size");
    const huge = new Uint8Array(MAX_PREVIEW_BYTES + 1);
    huge.set(makePng().subarray(0, 8));
    expect(() => previewPng({ png: huge })).toThrow("over 4 MB");
  });

  it("is asked for at 640 × 400 in the design's sandbox", async () => {
    const png = makePng();
    const preview = vi.fn((_input: unknown) => ({ png, width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT }));
    const files = { "circuit.js": "c", "layout.json": "{}" };
    await expect(drawPreview(fakeRunner({ preview }), files)).resolves.toBe(png);
    expect(preview).toHaveBeenCalledWith({ files, width: 640, height: 400 });
    // A runtime without the op yet: the run rejects, and so does the drawing.
    await expect(drawPreview(fakeRunner({ evaluate: () => ({ ok: true }) }), files)).rejects.toThrow('No op "preview"');
  });
});

describe("keeping preview.png current", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** A refresher whose drawings and saves are recorded; storage's preview.png version counts up from 0. */
  function harness(overrides: Partial<PreviewRefreshDeps> = {}) {
    const png = makePng();
    const draws: Record<string, string>[] = [];
    const saves: Uint8Array[] = [];
    const logs: unknown[] = [];
    let version = 0;
    const refresher = new PreviewRefresher({
      draw: async (files) => {
        draws.push(files);
        return png;
      },
      save: async (bytes) => {
        saves.push(bytes);
        version += 1;
        return version;
      },
      canWrite: () => true,
      log: (error) => logs.push(error),
      ...overrides,
    });
    return { refresher, png, draws, saves, logs };
  }

  it("draws about three seconds after the last change, once, and saves the bytes it drew", async () => {
    const h = harness();
    h.refresher.update(stateOf({ "model.js": "a" }));
    await vi.advanceTimersByTimeAsync(2000);
    h.refresher.update(stateOf({ "model.js": "ab" }, { sourcesChangedAt: T0 + 2000 }));
    await vi.advanceTimersByTimeAsync(PREVIEW_DELAY_MS - 1);
    expect(h.draws).toHaveLength(0);
    expect(h.refresher.waiting).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.draws).toEqual([{ "model.js": "ab" }]);
    expect(h.saves).toEqual([h.png]);
    expect(h.refresher.last).toEqual({ key: previewKey({ "model.js": "ab" }), ok: true, version: 1 });
  });

  it("doesn't restart the countdown for an update that changes nothing", async () => {
    const h = harness();
    const state = stateOf({ "model.js": "a" });
    h.refresher.update(state);
    await vi.advanceTimersByTimeAsync(2000);
    h.refresher.update({ ...state });
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.draws).toHaveLength(1);
  });

  it("never loops: its own write doesn't count as a change", async () => {
    const h = harness();
    const files = { "model.js": "a" };
    h.refresher.update(stateOf(files));
    await vi.advanceTimersByTimeAsync(PREVIEW_DELAY_MS);
    expect(h.saves).toHaveLength(1);
    // The tree before it hears of the write, then with it: preview.png v1, even dated before the sources.
    h.refresher.update(stateOf(files));
    h.refresher.update(stateOf(files, pictured(1, T0 - 60_000)));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(h.draws).toHaveLength(1);
    expect(h.refresher.waiting).toBe(false);
  });

  it("draws one at a time, and the newest text after", async () => {
    let release: (png: Uint8Array) => void = () => undefined;
    const draws: string[] = [];
    const h = harness({
      draw: (files) => {
        draws.push(files["model.js"]!);
        return new Promise<Uint8Array>((resolve) => {
          release = resolve;
        });
      },
    });
    h.refresher.update(stateOf({ "model.js": "a" }));
    await vi.advanceTimersByTimeAsync(PREVIEW_DELAY_MS);
    expect(h.refresher.running).toBe(true);
    // Changes while it draws wait for it.
    h.refresher.update(stateOf({ "model.js": "b" }, { sourcesChangedAt: T0 + 4000 }));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(draws).toEqual(["a"]);
    release(makePng());
    await vi.advanceTimersByTimeAsync(0);
    expect(h.saves).toHaveLength(1);
    // "a" is v1 now, newer than the sources by the clock, but the text is "b": drawn again.
    h.refresher.update(stateOf({ "model.js": "b" }, { ...pictured(1, T0 + 34_000), sourcesChangedAt: T0 + 4000 }));
    await vi.advanceTimersByTimeAsync(PREVIEW_DELAY_MS);
    expect(draws).toEqual(["a", "b"]);
  });

  it("waits until the text is saved, and draws only a text it hasn't drawn", async () => {
    const h = harness();
    const files = { "model.js": "a" };
    h.refresher.update(stateOf(files));
    await vi.advanceTimersByTimeAsync(PREVIEW_DELAY_MS);
    h.refresher.update(stateOf(files, pictured(1, T0 + 3000)));
    // Typing in Code: drafts, unsaved, keystroke after keystroke.
    for (const text of ["a ", "a /", "a //", "a /"]) {
      h.refresher.update(stateOf({ "model.js": text }, { ...pictured(1, T0 + 3000), settled: false }));
      await vi.advanceTimersByTimeAsync(500);
    }
    // Typed back to "a", and saved: the sources are newer, but it's the text the picture shows.
    h.refresher.update(stateOf(files, { ...pictured(1, T0 + 3000), sourcesChangedAt: T0 + 6000 }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.draws).toHaveLength(1);
    // A real change, saved: one more picture.
    h.refresher.update(stateOf({ "model.js": "a // a bracket" }, { ...pictured(1, T0 + 3000), sourcesChangedAt: T0 + 70_000 }));
    await vi.advanceTimersByTimeAsync(PREVIEW_DELAY_MS);
    expect(h.draws).toHaveLength(2);
  });

  it("never draws or writes for someone who can't edit", async () => {
    const h = harness();
    h.refresher.update(stateOf({ "model.js": "a" }, { canEdit: false }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.draws).toHaveLength(0);
    expect(h.saves).toHaveLength(0);
  });

  it("doesn't write when the person can no longer edit by the time it has drawn", async () => {
    let can = true;
    const h = harness({
      canWrite: () => can,
      draw: async () => {
        can = false;
        return makePng();
      },
    });
    h.refresher.update(stateOf({ "model.js": "a" }));
    await vi.advanceTimersByTimeAsync(PREVIEW_DELAY_MS);
    expect(h.saves).toHaveLength(0);
  });

  it("does nothing visible when it fails, logs once, and tries again only for a new text", async () => {
    let draws = 0;
    const h = harness({
      draw: async () => {
        draws += 1;
        throw new Error("model.js:3: cad.box takes size: [x, y, z].");
      },
    });
    h.refresher.update(stateOf({ "model.js": "broken" }));
    await vi.advanceTimersByTimeAsync(PREVIEW_DELAY_MS);
    expect(draws).toBe(1);
    expect(h.saves).toHaveLength(0);
    expect(h.logs).toHaveLength(1);
    expect(String(h.logs[0])).toContain("cad.box takes size");
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(draws).toBe(1);
    h.refresher.update(stateOf({ "model.js": "still broken" }, { sourcesChangedAt: T0 + 700_000 }));
    await vi.advanceTimersByTimeAsync(PREVIEW_DELAY_MS);
    expect(draws).toBe(2);
    expect(h.logs).toHaveLength(1);
  });

  it("treats a save that fails (a conflict) like a failed drawing", async () => {
    const h = harness({ save: () => Promise.reject(new Error("Someone saved a newer preview.png")) });
    h.refresher.update(stateOf({ "model.js": "a" }, pictured(2, T0 - 1)));
    await vi.advanceTimersByTimeAsync(PREVIEW_DELAY_MS);
    expect(h.logs).toHaveLength(1);
    expect(h.refresher.last).toEqual({ key: previewKey({ "model.js": "a" }), ok: false, version: 2 });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(h.draws).toHaveLength(1);
    // Their newer picture arrives: current, nothing more to do.
    h.refresher.update(stateOf({ "model.js": "a" }, pictured(3, T0 + 5000)));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(h.draws).toHaveLength(1);
  });

  it("stops when the design closes", async () => {
    const h = harness();
    h.refresher.update(stateOf({ "model.js": "a" }));
    h.refresher.dispose();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.draws).toHaveLength(0);
  });
});
