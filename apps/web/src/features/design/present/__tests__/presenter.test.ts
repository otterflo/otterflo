import { describe, expect, it } from "vitest";
import { asksToPresent } from "../presenter";

const press = (init: Partial<KeyboardEvent> = {}, inside: string | null = null) =>
  ({
    key: "π",
    code: "KeyP",
    altKey: true,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    defaultPrevented: false,
    target: { closest: (selector: string) => (inside && selector.split(", ").includes(inside) ? {} : null) },
    ...init,
  }) as unknown as KeyboardEvent;

describe("the key that presents a design", () => {
  it("is ⌥P, also where that types another letter", () => {
    expect(asksToPresent(press())).toBe(true);
    expect(asksToPresent(press({ key: "p" }))).toBe(true);
    expect(asksToPresent(press({ altKey: false, key: "p" }))).toBe(false);
    expect(asksToPresent(press({ shiftKey: true }))).toBe(false);
  });

  it("types in a field, and leaves a key alone that something else took", () => {
    expect(asksToPresent(press({}, "textarea"))).toBe(false);
    expect(asksToPresent(press({}, "input"))).toBe(false);
    expect(asksToPresent(press({}, "[contenteditable='true']"))).toBe(false);
    expect(asksToPresent(press({ defaultPrevented: true }))).toBe(false);
    expect(asksToPresent(press({ target: null }))).toBe(true);
  });
});
