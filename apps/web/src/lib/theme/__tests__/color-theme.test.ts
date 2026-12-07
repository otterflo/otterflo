import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyColorTheme, COLOR_THEMES, isColorTheme, readColorTheme, setColorTheme, themeAttribute } from "../color-theme";

/** A root element that only keeps its attributes. */
function fakeRoot() {
  const attributes = new Map<string, string>();
  return {
    attributes,
    setAttribute: (name: string, value: string) => void attributes.set(name, value),
    removeAttribute: (name: string) => void attributes.delete(name),
  };
}

describe("color themes", () => {
  const saved = new Map<string, string>();
  beforeEach(() => {
    saved.clear();
    globalThis.localStorage = {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
      removeItem: (key: string) => void saved.delete(key),
    } as Storage;
  });
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "localStorage");
  });

  it("knows Otterflo's own look and the four themes", () => {
    expect(COLOR_THEMES.map((theme) => theme.id)).toEqual(["otterflo", "kelp", "riverbed", "sandbar", "pebble"]);
    expect(isColorTheme("kelp")).toBe(true);
    expect(isColorTheme("neon")).toBe(false);
    expect(isColorTheme(null)).toBe(false);
  });

  it("reads Otterflo's look when nothing, or something unknown, is saved", () => {
    expect(readColorTheme()).toBe("otterflo");
    saved.set("otterflo.colorTheme", JSON.stringify("neon"));
    expect(readColorTheme()).toBe("otterflo");
    saved.set("otterflo.colorTheme", "not json");
    expect(readColorTheme()).toBe("otterflo");
  });

  it("puts a theme on the root, and takes it off for Otterflo's look", () => {
    const root = fakeRoot();
    applyColorTheme("sandbar", root);
    expect(root.attributes.get("data-theme")).toBe("sandbar");
    applyColorTheme("otterflo", root);
    expect(root.attributes.has("data-theme")).toBe(false);
    expect(themeAttribute("otterflo")).toBeUndefined();
    expect(themeAttribute("pebble")).toBe("pebble");
  });

  it("saves a choice on this device", () => {
    setColorTheme("riverbed");
    expect(readColorTheme()).toBe("riverbed");
    expect(JSON.parse(saved.get("otterflo.colorTheme")!)).toBe("riverbed");
  });
});
