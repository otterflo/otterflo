import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ItemCard, ItemChip, ItemText } from "../item-card";
import type { ItemFacts } from "../item-views";

// docs/design.md, "Focus": no focus rings anywhere. Keyboard focus looks like hover: darker text,
// a darker border or the hover fill.
const facts: ItemFacts = { kind: "task", prefix: "MKT-12", title: "Draft launch emails", meta: ["In progress"] };
const props = { href: "/w/acme/tasks/MKT-12", icon: null, facts, onOpen: () => undefined };

const classesOf = (html: string) => [...html.matchAll(/class="([^"]*)"/g)].map((match) => match[1]!).join(" ");

describe("item links in chat text", () => {
  it("never draw a focus ring: a focused link darkens as it does on hover", () => {
    const text = classesOf(renderToStaticMarkup(createElement(ItemText, props)));
    expect(text).not.toMatch(/\bring\b|ring-/);
    expect(text).toContain("focus-visible:text-foreground");
    expect(text).toContain("focus-visible:decoration-current");
  });

  it("keeps chips and cards ring-free too", () => {
    for (const element of [createElement(ItemChip, props), createElement(ItemCard, props)]) {
      expect(classesOf(renderToStaticMarkup(element))).not.toMatch(/focus-visible:ring|focus:ring/);
    }
  });
});
