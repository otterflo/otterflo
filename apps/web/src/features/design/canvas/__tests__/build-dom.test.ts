import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { applyBuild, BUILD_ATTRIBUTE, BUILD_CSS, drawnOids, RESET_CSS, shadowContent, type BuildTarget } from "../artboard-html";
import { ArtboardLabel } from "../canvas";

/** A drawn layer, as much of one as applyBuild touches. */
class FakeLayer implements BuildTarget {
  attributes: Map<string, string>;
  writes = 0;
  constructor(oid: string, extra: Record<string, string> = {}) {
    this.attributes = new Map([["data-oid", oid], ...Object.entries(extra)]);
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  setAttribute(name: string, value: string) {
    this.writes++;
    this.attributes.set(name, value);
  }
  removeAttribute(name: string) {
    this.writes++;
    this.attributes.delete(name);
  }
}

const shadow = (layers: FakeLayer[]) => ({ querySelectorAll: (selector: string) => (selector === "[data-oid]" ? layers : []) });
const phaseOf = (layer: FakeLayer) => layer.getAttribute(BUILD_ATTRIBUTE);

describe("the build on the drawn DOM", () => {
  it("puts each layer's phase on it, and takes it off once it is done", () => {
    const layers = [new FakeLayer("k3f9x2ab"), new FakeLayer("head01"), new FakeLayer("cta001")];
    const root = shadow(layers);

    applyBuild(root, new Map([["head01", "writing"], ["cta001", "writing"]]));
    expect(layers.map(phaseOf)).toEqual([null, "writing", "writing"]);

    applyBuild(root, new Map([["head01", "settling"], ["cta001", "settling"]]));
    expect(layers.map(phaseOf)).toEqual([null, "settling", "settling"]);

    applyBuild(root, new Map());
    expect(layers.map(phaseOf)).toEqual([null, null, null]);
  });

  it("leaves layers alone when nothing changes", () => {
    const layer = new FakeLayer("head01", { [BUILD_ATTRIBUTE]: "writing" });
    applyBuild(shadow([layer]), new Map([["head01", "writing"]]));
    applyBuild(shadow([new FakeLayer("cta001")]), new Map());
    expect(layer.writes).toBe(0);
  });

  it("reads which oids a drawing holds", () => {
    expect([...drawnOids(shadow([new FakeLayer("k3f9x2ab"), new FakeLayer("head01")]))]).toEqual(["k3f9x2ab", "head01"]);
  });
});

describe("the build's stylesheet", () => {
  it("goes into every artboard's shadow root, after the reset and before the kit", () => {
    const content = shadowContent("<div data-artboard></div>", ":host { --brand-primary: #4338CA; }");
    expect(content.indexOf(RESET_CSS)).toBeLessThan(content.indexOf(BUILD_CSS));
    expect(content.indexOf(BUILD_CSS)).toBeLessThan(content.indexOf("--brand-primary"));
  });

  it("draws writing layers as a dot screen and grows the mask from nothing to whole", () => {
    expect(BUILD_CSS).toContain(`[${BUILD_ATTRIBUTE}="writing"]`);
    expect(BUILD_CSS).toMatch(/radial-gradient\(circle, color-mix\(in srgb, var\(--otterflo-build-ink, #1559e8\) 75%, transparent\) 1\.7px, transparent 2\.3px\) 0 0 \/ 10px 10px/);
    expect(BUILD_CSS).toContain("visibility: hidden");
    expect(BUILD_CSS).toContain(`[${BUILD_ATTRIBUTE}="settling"]`);
    expect(BUILD_CSS).toContain("animation: otterflo-build-settle 0.75s ease-out both");
    expect(BUILD_CSS).toMatch(/@keyframes otterflo-build-settle \{ from \{ --otterflo-build-r: 0px; \} to \{ --otterflo-build-r: 8px; \} \}/);
  });

  it("does nothing under reduced motion: every rule that changes a layer is inside the no-preference query", () => {
    const query = "@media (prefers-reduced-motion: no-preference) {";
    const start = BUILD_CSS.indexOf(query);
    expect(start).toBeGreaterThan(-1);
    const outside = BUILD_CSS.slice(0, start);
    expect(outside).not.toContain(BUILD_ATTRIBUTE);
    // The query closes at the stylesheet's last brace, so every layer rule sits inside it.
    let depth = 0;
    let end = -1;
    for (let at = start; at < BUILD_CSS.length; at++) {
      if (BUILD_CSS[at] === "{") depth++;
      else if (BUILD_CSS[at] === "}" && --depth === 0) {
        end = at;
        break;
      }
    }
    expect(end).toBe(BUILD_CSS.lastIndexOf("}"));
    for (const match of BUILD_CSS.matchAll(new RegExp(`\\[${BUILD_ATTRIBUTE}=`, "g"))) expect(match.index).toBeGreaterThan(start);
  });
});

describe("the frame loader beside an artboard's name", () => {
  const label = (loader: Parameters<typeof ArtboardLabel>[0]["loader"], extra: Partial<Parameters<typeof ArtboardLabel>[0]> = {}) =>
    renderToStaticMarkup(createElement(ArtboardLabel, { artboard: "home0001", name: "Home", selected: false, loader, size: { width: 390, height: 844 }, ...extra }));

  it("moves the sea at the frame size with “Designing” while the agent writes", () => {
    const markup = label("working");
    expect(markup).toContain('data-frame-loader="working"');
    expect(markup).toContain('data-state="working"');
    expect(markup).toContain('data-size="frame"');
    expect(markup).toContain("Designing");
    // The name stays in ink.
    expect(markup).toMatch(/text-foreground"[^>]*>Home</);
  });

  it("lies flat and gray, without words, then fades", () => {
    expect(label("flat")).toContain('data-state="done"');
    expect(label("flat")).not.toContain("Designing");
    expect(label("fading")).toMatch(/data-frame-loader="fading"[^>]*opacity-0|opacity-0[^>]*data-frame-loader="fading"/);
  });

  it("shows New or the size when no agent writes it", () => {
    expect(label(null, { isNew: true })).toContain(">New<");
    expect(label(null)).toContain("390×844");
    expect(label(null)).not.toContain("halftone-sea");
  });
});
