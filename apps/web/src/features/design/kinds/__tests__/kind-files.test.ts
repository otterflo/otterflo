import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConflictError } from "@/lib/storage/client";
import { AUTOSAVE_MS } from "@/features/files/editor/autosave";
import { isKindTextName, kindMediaType, KindFilesSession, WRITE_DELAY_MS, type KindFilesDeps } from "../kind-files";

/** Storage as the session sees it: text by node and version, saves over a base version. */
function fakeStorage() {
  const versions = new Map<string, string[]>();
  const saves: Array<{ nodeId: string; text: string; base: number; mediaType: string }> = [];
  const created: Array<{ name: string; text: string; mediaType: string }> = [];
  let next = 1;
  const by = { userId: "u-sam", name: "Sam Taylor", agent: null, device: null };
  const deps: KindFilesDeps = {
    read: async (nodeId, version) => {
      const text = versions.get(nodeId)?.[version - 1];
      if (text === undefined) throw new Error("no such version");
      return text;
    },
    save: async (nodeId, text, base, mediaType) => {
      saves.push({ nodeId, text, base, mediaType });
      const list = versions.get(nodeId)!;
      if (base !== list.length) {
        return { conflict: new ConflictError("conflict", { version: list.length, createdBy: by } as never, null) };
      }
      list.push(text);
      return { result: { node: { id: nodeId }, version: { version: list.length } } as never };
    },
    create: async (name, text, mediaType) => {
      created.push({ name, text, mediaType });
      const nodeId = `n-${next++}`;
      versions.set(nodeId, [text]);
      return { nodeId, version: 1 };
    },
  };
  return {
    deps,
    saves,
    created,
    put(nodeId: string, text: string) {
      const list = versions.get(nodeId) ?? [];
      list.push(text);
      versions.set(nodeId, list);
      return list.length;
    },
  };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

describe("a kind design's files", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("reads each file at the tree's version, and lists the kind's sources that aren't there yet", async () => {
    const storage = fakeStorage();
    storage.put("m", "export default function model() {}");
    const session = new KindFilesSession(storage.deps);
    session.sync([{ name: "model.js", nodeId: "m", version: 1 }], ["model.js", "params.json"]);
    expect(session.getSnapshot().loaded).toBe(false);
    await flush();
    const state = session.getSnapshot();
    expect(state.loaded).toBe(true);
    expect(state.files).toEqual({
      "model.js": { nodeId: "m", text: "export default function model() {}", version: 1 },
      "params.json": { nodeId: null, text: "", version: 0 },
    });
    expect(state.saveState).toBe("saved");
  });

  it("autosaves the Code view's edits after a pause, over the version it read", async () => {
    const storage = fakeStorage();
    storage.put("m", "a");
    const session = new KindFilesSession(storage.deps);
    session.sync([{ name: "model.js", nodeId: "m", version: 1 }]);
    await flush();
    session.set("model.js", "ab");
    session.set("model.js", "abc");
    expect(session.getSnapshot().files["model.js"]!.text).toBe("abc");
    expect(session.getSnapshot().saveState).toBe("saving");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(storage.saves).toEqual([{ nodeId: "m", text: "abc", base: 1, mediaType: "text/javascript" }]);
    expect(session.getSnapshot().files["model.js"]).toEqual({ nodeId: "m", text: "abc", version: 2 });
    expect(session.getSnapshot().saveState).toBe("saved");
    // Typing back what is saved saves nothing.
    session.set("model.js", "abc");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(storage.saves).toHaveLength(1);
  });

  it("makes a file that isn't there on a View's write, and resolves once it is saved", async () => {
    const storage = fakeStorage();
    const session = new KindFilesSession(storage.deps);
    session.sync([], ["params.json"]);
    let done = false;
    const written = session.write("params.json", '{ "width": { "value": 40 } }\n').then(() => (done = true));
    expect(session.getSnapshot().files["params.json"]!.text).toContain("40");
    await vi.advanceTimersByTimeAsync(WRITE_DELAY_MS);
    await written;
    expect(done).toBe(true);
    expect(storage.created).toEqual([{ name: "params.json", text: '{ "width": { "value": 40 } }\n', mediaType: "application/json" }]);
    expect(session.getSnapshot().files["params.json"]).toMatchObject({ nodeId: "n-1", version: 1 });
    // The tree catching up changes nothing.
    session.sync([{ name: "params.json", nodeId: "n-1", version: 1 }], ["params.json"]);
    await flush();
    expect(session.getSnapshot().files["params.json"]!.text).toContain("40");
  });

  it("reloads a file someone else saved while this tab has nothing unsaved", async () => {
    const storage = fakeStorage();
    storage.put("l", "{}");
    const session = new KindFilesSession(storage.deps);
    session.sync([{ name: "layout.json", nodeId: "l", version: 1 }]);
    await flush();
    const version = storage.put("l", '{ "tracks": [] }');
    session.sync([{ name: "layout.json", nodeId: "l", version }]);
    await flush();
    expect(session.getSnapshot().files["layout.json"]).toEqual({ nodeId: "l", text: '{ "tracks": [] }', version: 2 });
  });

  it("waits for the person when someone saved over unsaved text: Show theirs or Keep mine", async () => {
    const storage = fakeStorage();
    storage.put("c", "one");
    const session = new KindFilesSession(storage.deps);
    session.sync([{ name: "circuit.js", nodeId: "c", version: 1 }]);
    await flush();
    session.set("circuit.js", "mine");
    // An agent saves first.
    storage.put("c", "theirs");
    session.sync([{ name: "circuit.js", nodeId: "c", version: 2 }]);
    await flush();
    // Unsaved text stays while the newer version waits.
    expect(session.getSnapshot().files["circuit.js"]!.text).toBe("mine");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    const state = session.getSnapshot();
    expect(state.conflict).toEqual({ name: "circuit.js", by: expect.objectContaining({ name: "Sam Taylor" }) });
    expect(state.saveState).toBe("unsaved");
    // No retries while it waits.
    await vi.advanceTimersByTimeAsync(10 * AUTOSAVE_MS);
    expect(storage.saves).toHaveLength(1);

    session.keepMine("circuit.js");
    await flush();
    expect(storage.saves.at(-1)).toMatchObject({ text: "mine", base: 2 });
    expect(session.getSnapshot()).toMatchObject({ conflict: null, saveState: "saved" });
    expect(session.getSnapshot().files["circuit.js"]).toMatchObject({ text: "mine", version: 3 });

    session.set("circuit.js", "mine again");
    storage.put("c", "theirs again");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(session.getSnapshot().conflict?.name).toBe("circuit.js");
    session.showTheirs("circuit.js");
    await flush();
    expect(session.getSnapshot()).toMatchObject({ conflict: null, saveState: "saved" });
    expect(session.getSnapshot().files["circuit.js"]).toMatchObject({ text: "theirs again", version: 4 });
  });

  it("says Not saved after a failed save and tries again, backing off", async () => {
    const storage = fakeStorage();
    storage.put("m", "a");
    let fail = true;
    const session = new KindFilesSession({ ...storage.deps, save: async (...args) => (fail ? {} : storage.deps.save(...args)) });
    session.sync([{ name: "model.js", nodeId: "m", version: 1 }]);
    await flush();
    session.set("model.js", "b");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(session.getSnapshot().saveState).toBe("unsaved");
    fail = false;
    await vi.advanceTimersByTimeAsync(2000);
    expect(session.getSnapshot()).toMatchObject({ saveState: "saved", files: { "model.js": { text: "b", version: 2 } } });
  });

  it("knows text files and their types", () => {
    expect(["model.js", "params.json", "notes.md", "bom.csv"].every(isKindTextName)).toBe(true);
    expect(["bracket.stl", "board.zip", "design.json.bak"].some(isKindTextName)).toBe(false);
    expect(kindMediaType("circuit.js")).toBe("text/javascript");
    expect(kindMediaType("layout.json")).toBe("application/json");
  });
});

describe("a kind design's files, closed and opened again", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("saves what waits as it closes, takes edits again once started, and never leaves a write waiting", async () => {
    const storage = fakeStorage();
    storage.put("m", "a");
    const session = new KindFilesSession(storage.deps);
    session.sync([{ name: "model.js", nodeId: "m", version: 1 }]);
    await flush();
    session.set("model.js", "b");
    session.dispose();
    await flush();
    expect(storage.saves.map((save) => save.text)).toEqual(["b"]);
    await expect(session.write("model.js", "c")).resolves.toBeUndefined();
    session.start();
    session.set("model.js", "d");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(storage.saves.map((save) => save.text)).toEqual(["b", "d"]);
  });
});
