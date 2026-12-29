import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { smallDom } from "@/test/small-dom";
import { ArtboardLabel } from "../artboard-label";

const label = (props: Partial<ComponentProps<typeof ArtboardLabel>> = {}) =>
  renderToStaticMarkup(createElement(ArtboardLabel, { artboard: "home0001", number: 3, name: "On a phone", size: { width: 390, height: 844 }, width: 300, ...props }));

describe("an artboard's name over its corner", () => {
  it("is its number and its name, with its size in the tooltip", () => {
    const markup = label();
    expect(smallDom(markup).textContent).toBe("3On a phone");
    expect(markup).toContain('title="On a phone · 390 × 844"');
    expect(markup).not.toContain("halftone-sea");
  });

  it("has no number when it is the only artboard", () => {
    expect(smallDom(label({ number: undefined })).textContent).toBe("On a phone");
  });

  it("is never wider than the artboard", () => {
    expect(label({ width: 120 })).toContain("max-width:120px");
  });

  it("says New for one the person hasn't seen, and only where there is room for it", () => {
    expect(label({ isNew: true })).toContain(">New<");
    expect(label({ isNew: true, width: 80 })).not.toContain(">New<");
  });

  it("moves the dots while an agent writes it, in place of New", () => {
    const markup = label({ loader: "working", isNew: true });
    expect(markup).toContain('data-frame-loader="working"');
    expect(markup).toContain('data-state="working"');
    expect(markup).toContain("An agent is designing this");
    expect(markup).not.toContain(">New<");
    // Its name keeps its color.
    expect(markup).toMatch(/text-foreground"[^>]*>On a phone</);
  });

  it("lets them lie still for a moment when the agent has stopped, then fades them", () => {
    expect(label({ loader: "flat" })).toContain('data-state="done"');
    expect(label({ loader: "flat" })).not.toContain("An agent is designing this");
    expect(label({ loader: "fading" })).toMatch(/data-frame-loader="fading"[^>]*opacity-0|opacity-0[^>]*data-frame-loader="fading"/);
  });

  it("is a field while its name is being changed, wider than the artboard when that is small", () => {
    const markup = label({ width: 40, onRenamed: () => {} });
    expect(markup).toContain('aria-label="Name"');
    expect(markup).toContain('value="On a phone"');
    expect(markup).not.toContain("max-width");
    expect(markup).not.toContain("title=");
  });
});
