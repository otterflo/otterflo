import { describe, expect, it } from "vitest";
import { fieldFrom, type Written } from "../use-find";

describe("a search field and its address", () => {
  const typed = (...texts: string[]): Written => ({ all: new Set(texts), last: texts.at(-1) ?? "" });

  it("keeps what was typed since, while the address catches up", () => {
    const written = typed("a", "ab", "abc");
    expect(fieldFrom(written, "a")).toBeNull();
    expect(fieldFrom(written, "abc")).toBeNull();
    // From here on the same words can only come from somewhere else.
    expect(fieldFrom(written, "a")).toBe("a");
  });

  it("follows a link that changes the address", () => {
    expect(fieldFrom(typed(), "invoice")).toBe("invoice");
    expect(fieldFrom(typed("invoice"), "")).toBe("");
  });

  it("isn't emptied by its own clearing coming back", () => {
    expect(fieldFrom(typed("a", ""), "")).toBeNull();
  });
});
