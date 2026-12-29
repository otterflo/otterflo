import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SectionFrame } from "../section-frame";

const frame = (props: Partial<Parameters<typeof SectionFrame>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(
      SectionFrame,
      {
        id: "chats",
        label: "Chats",
        collapsed: false,
        dot: false,
        first: false,
        last: true,
        dropLine: false,
        newItem: null,
        onToggle: () => {},
        onMove: () => {},
        onDragStart: () => {},
        onDragEnd: () => {},
        children: createElement("p", null, "rows"),
        ...props,
      },
    ),
  );

describe("a side panel section", () => {
  it("shows its name and rows while open", () => {
    const html = frame();
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain(">Chats<");
    expect(html).toContain("<p>rows</p>");
    expect(html).toContain('draggable="true"');
    expect(html).not.toContain("Something new");
  });

  it("keeps its place collapsed, with the dot when something new arrived", () => {
    const html = frame({ collapsed: true, dot: true });
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("<p>rows</p>");
    expect(html).toContain('aria-label="Something new"');
  });

  it("shows where a dragged section lands", () => {
    expect(frame({ dropLine: true })).toContain("h-0.5 flex-1 bg-link");
    expect(frame({ dropLine: false })).not.toContain("h-0.5 flex-1 bg-link");
  });
});
