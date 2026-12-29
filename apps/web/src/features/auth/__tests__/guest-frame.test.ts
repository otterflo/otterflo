import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GuestFrame, SHEET, SheetHead, type GuestFrameProps } from "../guest-frame";

const page = (props: GuestFrameProps) => renderToStaticMarkup(createElement(GuestFrame, props));
const sheet = createElement("section", { className: SHEET }, createElement(SheetHead), "What there is to do");

describe("a page outside a workspace", () => {
  it("has the logo, and one heading in the sheet with the line under it", () => {
    const html = page({ title: "Sign in", line: "Welcome back.", footer: "New to Otterflo?", children: sheet });
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Otterflo"');
    const card = html.slice(html.indexOf("<section"), html.indexOf("</section>"));
    expect(card).toMatch(/<h1[^>]*>Sign in<\/h1>/);
    for (const text of ["Welcome back.", "What there is to do"]) expect(card).toContain(text);
    expect(card).not.toContain("New to Otterflo?");
    expect(html.slice(html.indexOf("<main"))).toContain("New to Otterflo?");
  });

  it("has no heading of its own when the sheet brings one", () => {
    const html = page({ children: createElement("section", null, createElement(SheetHead), createElement("h1", null, "Sign in on this Mac?")) });
    expect(html.match(/<h1/g)).toHaveLength(1);
  });

  it("says that it loads, without a heading that nobody knows yet", () => {
    const html = page({ busy: true });
    expect(html).not.toContain("<h1");
    expect(html).toContain('aria-busy="true"');
  });

  it("has a way back when there is one", () => {
    expect(page({ title: "New workspace", back: { label: "Back to Acme", onClick: () => {} }, children: sheet })).toContain("Back to Acme");
    expect(page({ title: "New workspace", children: sheet })).not.toContain("<button");
  });
});
