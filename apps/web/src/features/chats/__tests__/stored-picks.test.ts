import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isStringArray } from "@/lib/local-storage";
import { useChatMode } from "../mode";
import { hearPicks, tellPicks, usePicks, useStoredPick } from "../stored-picks";
import { hookValue, scene } from "./open-chat-fixtures";

/* What a message box picks and this device keeps, with more than one box on screen. */

/** A box is drawn on the server, where effects don't run: what they would do, for a test to do by hand. */
const effects = vi.hoisted(() => [] as Array<() => unknown>);
vi.mock("react", async (original) => ({ ...(await original<typeof import("react")>()), useEffect: (effect: () => unknown) => void effects.push(effect) }));
/** Puts the boxes drawn since the last call on screen, where they hear the others; the answer closes them. */
const opened = () => {
  const closes = effects.splice(0).map((effect) => effect());
  return () => {
    for (const close of closes) if (typeof close === "function") close();
  };
};

const memory = new Map<string, string>();
beforeEach(() => {
  memory.clear();
  effects.length = 0;
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

const isString = (value: unknown): value is string => typeof value === "string";

describe("telling the other boxes", () => {
  it("reaches every box but the one it was picked in, under its own key only", () => {
    const [home, panel, elsewhere] = [vi.fn(), vi.fn(), vi.fn()];
    const closed = [hearPicks("agent", home), hearPicks("agent", panel), hearPicks("models", elsewhere)];
    tellPicks("agent", "codex", home);
    expect(home).not.toHaveBeenCalled();
    expect(panel.mock.calls).toEqual([["codex"]]);
    expect(elsewhere).not.toHaveBeenCalled();
    for (const close of closed) close();
  });

  it("leaves out a box that closed", () => {
    const [home, panel] = [vi.fn(), vi.fn()];
    hearPicks("agent", home)();
    const close = hearPicks("agent", panel);
    tellPicks("agent", "codex");
    expect(home).not.toHaveBeenCalled();
    expect(panel).toHaveBeenCalledOnce();
    close();
  });
});

describe("a pick kept on this device", () => {
  it("is read back, and falls back when it isn't one", () => {
    const place = () => hookValue(scene(), () => useStoredPick("place", "cloud", isString))[0];
    expect(place()).toBe("cloud");
    memory.set("place", JSON.stringify("auto"));
    expect(place()).toBe("auto");
    memory.set("place", JSON.stringify(["auto"]));
    expect(place()).toBe("cloud");
  });

  it("is stored and told at once, not once its box draws it", () => {
    const heard = vi.fn();
    const close = hearPicks("favorites", heard);
    const [, setFavorites] = hookValue(scene(), () => useStoredPick<string[]>("favorites", [], isStringArray));
    // Two before the next draw: the second counts on the first.
    setFavorites((previous) => [...previous, "a"]);
    setFavorites((previous) => [...previous, "b"]);
    expect(memory.get("favorites")).toBe(JSON.stringify(["a", "b"]));
    expect(heard.mock.calls).toEqual([[["a"]], [["a", "b"]]]);
    close();
  });

  it("is added to what was picked since its box closed", () => {
    // Two boxes; neither hears the other, as one that closed while its message was on its way.
    const favorites = () => hookValue(scene(), () => useStoredPick<string[]>("favorites", ["kept"], isStringArray))[1];
    const [closed, open] = [favorites(), favorites()];
    open((previous) => [...previous, "a"]);
    closed((previous) => [...previous, "b"]);
    expect(memory.get("favorites")).toBe(JSON.stringify(["kept", "a", "b"]));
  });

  it("counts for a box that was only opening, though it couldn't hear yet", () => {
    const favorites = () => hookValue(scene(), () => useStoredPick<string[]>("favorites", ["kept"], isStringArray))[1];
    const first = favorites();
    const closeFirst = opened();
    const late = favorites();
    first((previous) => [...previous, "a"]);
    const closeLate = opened();
    expect(memory.get("favorites")).toBe(JSON.stringify(["kept", "a"]));
    late((previous) => [...previous, "b"]);
    expect(memory.get("favorites")).toBe(JSON.stringify(["kept", "a", "b"]));
    closeFirst();
    closeLate();
  });

  it("is stored from the start, when nothing was", () => {
    hookValue(scene(), () => useStoredPick("place", "cloud", isString));
    expect(memory.size).toBe(0);
    opened()();
    expect(memory.get("place")).toBe(JSON.stringify("cloud"));
  });

  it("is kept the way its owner writes it", () => {
    const written: string[][] = [];
    const [ids, change] = hookValue(scene(), () => usePicks<string[]>("ids", { read: () => ["kept"], write: (next) => written.push(next) }));
    expect(ids).toEqual(["kept"]);
    change((previous) => previous.filter((id) => id !== "kept"));
    expect(written).toEqual([[]]);
    expect(memory.has("ids")).toBe(false);
  });

  it("holds a new chat's mode as soon as its message made the chat", () => {
    const at = scene();
    hookValue(at, () => useChatMode(at.workspaceId, null)).keep("chat-new", "ask");
    expect(memory.get(`otterflo.chats.ask.${at.workspaceId}`)).toBe(JSON.stringify(["chat-new"]));
    expect(hookValue(at, () => useChatMode(at.workspaceId, "chat-new")).mode).toBe("ask");
    // Back to Auto: nothing is kept.
    hookValue(at, () => useChatMode(at.workspaceId, "chat-new")).onChange("auto");
    expect(memory.size).toBe(0);
  });
});
