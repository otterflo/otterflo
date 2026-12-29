import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ItemMention, ItemText } from "../item-card";
import { RecordPanel } from "../records/record-panel";
import { RecordRow } from "../records/record-row";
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

  it("keeps mentions and record rows ring-free too: focus underlines a mention and lights a row", () => {
    const mention = classesOf(renderToStaticMarkup(createElement(ItemMention, props)));
    expect(mention).not.toMatch(/focus-visible:ring|focus:ring/);
    expect(mention).toContain("group-focus-visible/mention:underline");
    const row = classesOf(
      renderToStaticMarkup(
        createElement(RecordRow, { id: "row", kind: "task", href: props.href, onGo: () => undefined, icon: null, title: "Draft launch emails" }),
      ),
    );
    expect(row).not.toMatch(/focus-visible:ring|focus:ring/);
    expect(row).toContain("has-[:focus-visible]:[--row:var(--accent)]");
    // Its arrow shows for the keyboard too.
    expect(row).toContain("group-has-[[data-record-go]:focus-visible]/record:opacity-100");
    const panel = classesOf(
      renderToStaticMarkup(createElement(RecordPanel, { primary: { label: "Open task", href: props.href, onOpen: () => undefined }, secondary: { label: "Open project", href: "/w/acme/projects/x", onOpen: () => undefined } })),
    );
    expect(panel).not.toMatch(/focus-visible:ring|focus:ring/);
  });

  it("never changes a row's weight when it opens: its title stays medium", () => {
    const row = renderToStaticMarkup(createElement(RecordRow, { id: "row", kind: "task", href: props.href, onGo: () => undefined, icon: null, title: "Draft launch emails" }));
    expect(row).toMatch(/<span dir="auto" class="[^"]*\bfont-medium\b[^"]*">Draft launch emails<\/span>/);
    expect(row).toContain('aria-expanded="false"');
  });
});
