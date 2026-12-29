import { describe, expect, it } from "vitest";
import { keptAsDrawn, putBack } from "../as-drawn";

/** An element with nothing but its attributes. */
function element(style: string | null): Element {
  const attributes = new Map(style === null ? [] : [["style", style]]);
  return {
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    removeAttribute: (name: string) => attributes.delete(name),
  } as unknown as Element;
}

describe("what a drag shows on an element", () => {
  it("is taken back as a whole, with the element's own look as it was", () => {
    const button = element("background-color: navy; padding: 12px;");
    const kept = keptAsDrawn(button, null);
    button.setAttribute("style", "background-color: navy; padding: 12px; width: 300px; translate: 4px 9px;");
    // It goes on: what is kept stays the first look.
    const later = keptAsDrawn(button, kept);
    button.setAttribute("style", "background-color: navy; padding: 12px; width: 420px;");
    putBack(later);
    expect(button.getAttribute("style")).toBe("background-color: navy; padding: 12px;");
  });

  it("leaves an element without a style of its own without one", () => {
    const plain = element(null);
    const kept = keptAsDrawn(plain, null);
    plain.setAttribute("style", "width: 10px;");
    putBack(kept);
    expect(plain.getAttribute("style")).toBeNull();
  });

  it("is kept anew when the artboard was drawn again in the middle", () => {
    const first = element("color: red;");
    const second = element("color: green;");
    const kept = keptAsDrawn(second, keptAsDrawn(first, null));
    second.setAttribute("style", "color: green; width: 10px;");
    putBack(kept);
    expect(second.getAttribute("style")).toBe("color: green;");
    expect(first.getAttribute("style")).toBe("color: red;");
  });

  it("is nothing for a press that never moved", () => {
    expect(() => putBack(null)).not.toThrow();
  });
});
