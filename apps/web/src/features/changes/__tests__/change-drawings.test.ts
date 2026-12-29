import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SharedCut } from "../board-cut";
import { BoardHalf } from "../change-drawings";

describe("an artboard in the picture of a change", () => {
  const drawn = (name: string | null) =>
    renderToStaticMarkup(
      createElement(BoardHalf, { board: { name, html: "<button>Shop now</button>", width: 1200, height: 800 }, side: "after", cut: new SharedCut(1), oids: [], css: "", images: new Map(), corners: "rounded-xl" }),
    );

  it("is a picture: nothing drawn in it takes a key or a click, and its name is still said", () => {
    // The name is outside of what is inert, where a screen reader finds it.
    expect(drawn("Home")).toMatch(/^<div role="img" aria-label="Home"[^>]*><div inert=""[^>]*><\/div><\/div>$/);
    expect(drawn(null)).toContain('aria-label="Artboard"');
  });
});
