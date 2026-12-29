import { describe, expect, it } from "vitest";
import { pageName } from "../page-said";

/** A page with these things on it, by the selectors they are looked for with. */
function shows(things: Record<string, string | null>): ParentNode {
  const box = (text: string) => ({ textContent: text, querySelector });
  function querySelector(selector: string): unknown {
    const text = things[selector];
    return text === undefined || text === null ? null : box(text);
  }
  return { querySelector } as unknown as ParentNode;
}
const PAGE = "main:not([hidden], [inert])";

describe("what a page that opened is called", () => {
  it("is its title, else where it says it is", () => {
    expect(pageName(shows({ [PAGE]: "", h1: " Slow customer list ", "[data-slot=crumbs] li:last-child": "DEV-52" }))).toBe("Slow customer list");
    expect(pageName(shows({ [PAGE]: "", "[data-slot=crumbs] li:last-child": "roadmap" }))).toBe("roadmap");
  });

  it("is the chat's name where the chat is the page", () => {
    expect(pageName(shows({ "[data-pane=chat] h2 button > :first-child": "Exports email" }))).toBe("Exports email");
  });

  it("isn't known while the page loads", () => {
    expect(pageName(shows({ [PAGE]: "" }))).toBeNull();
    expect(pageName(shows({ [PAGE]: "", h1: "  " }))).toBeNull();
  });
});
