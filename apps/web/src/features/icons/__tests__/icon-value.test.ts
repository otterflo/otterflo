import { describe, expect, it } from "vitest";
import { searchFolderIcons } from "../folder-catalog";
import { formatFolderIcon, formatIcon, isEmoji, parseIcon } from "../icon-value";

describe("parseIcon", () => {
  it("reads an emoji as itself", () => {
    expect(parseIcon("🎄")).toEqual({ kind: "emoji", emoji: "🎄" });
    expect(parseIcon("🧑‍💻")).toEqual({ kind: "emoji", emoji: "🧑‍💻" });
    expect(parseIcon("🇺🇸")).toEqual({ kind: "emoji", emoji: "🇺🇸" });
  });

  it("reads a curated icon in one of the eight colors", () => {
    expect(parseIcon("icon:star:red")).toEqual({ kind: "icon", name: "star", color: "red" });
    expect(parseIcon(" icon:rocket:navy ")).toEqual({ kind: "icon", name: "rocket", color: "navy" });
  });

  it("accepts every catalog drawing with its of- prefix and preserves legacy names", () => {
    const keys = searchFolderIcons("").flatMap((group) => group.icons.map(([name]) => name));
    expect(new Set(keys).size).toBe(136);
    for (const name of keys) {
      const value = formatFolderIcon(name, "blue");
      expect(value).toBe(`icon:of-${name}:blue`);
      const parsed = parseIcon(value);
      expect(parsed).toEqual({ kind: "icon", name: `of-${name}`, color: "blue" });
      expect(formatIcon(parsed!)).toBe(value);
    }
    expect(formatIcon(parseIcon("icon:rocket:blue")!)).toBe("icon:rocket:blue");
  });

  it("reads an upload by its id", () => {
    expect(parseIcon("upload:5B0C2E77-1111-4A2B-8C3D-0123456789AB")).toEqual({ kind: "upload", id: "5b0c2e77-1111-4a2b-8c3d-0123456789ab" });
  });

  it("isn't an icon otherwise, so the type icon shows", () => {
    for (const value of [
      null,
      undefined,
      "",
      "star",
      "icon:star",
      "icon:star:purple",
      "icon:unicorn-ship:red",
      "icon:frontend:teal",
      "icon:of-unknown-ship:teal",
      "icon:of-of-rocket:teal",
      "icon:of-rocket:purple",
      "icon:Star:red",
      "icon:star:red:extra",
      "upload:not-a-uuid",
      "hello 🎄",
      "🎄 🎄",
      "1",
      "x".repeat(65),
    ]) {
      expect(parseIcon(value as string | null | undefined)).toBeNull();
    }
  });

  it("refuses an emoji run longer than 16 characters", () => {
    expect(isEmoji("🎄".repeat(16))).toBe(true);
    expect(isEmoji("🎄".repeat(17))).toBe(false);
  });
});

describe("formatIcon", () => {
  it("writes what parseIcon reads", () => {
    for (const value of ["🎄", "icon:heart:pink", "upload:5b0c2e77-1111-4a2b-8c3d-0123456789ab"]) {
      expect(formatIcon(parseIcon(value)!)).toBe(value);
    }
  });
});
