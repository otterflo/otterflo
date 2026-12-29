import { parseArtboard } from "@otterflo/design";
import { createElement, type HTMLAttributes, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Canvas, type CanvasProps } from "../canvas";
import { CanvasController } from "../canvas-controller";
import { canvasIn } from "./canvas-element";

const id = "k3f9x2ab";
const html = `<div data-artboard data-oid="${id}" data-name="Sign in" style="width: 480px; height: 320px;">
  <div data-oid="card01" data-name="Card" style="position: absolute; left: 40px; top: 40px; width: 200px; height: 100px;"></div>
</div>`;
const STYLE = "position: absolute; left: 40px; top: 40px; width: 200px; height: 100px";

/** A drawn layer, as much of one as a drag on its edges touches. */
class Layer {
  styles: Map<string, string>;
  readonly style = { setProperty: (property: string, value: string) => void this.styles.set(property, value) };
  constructor(style: string) {
    this.styles = new Map(style.split("; ").map((entry) => entry.split(": ") as [string, string]));
  }
  getAttribute() {
    return [...this.styles].map(([property, value]) => `${property}: ${value}`).join("; ");
  }
  setAttribute(_name: string, style: string) {
    this.styles = new Layer(style).styles;
  }
  removeAttribute() {
    this.styles.clear();
  }
}

/** Presses the lower edge of the selected card and drags it through these heights. How the card is drawn then, and what was saved. */
function dragEdge(...points: number[]) {
  const card = new Layer(STYLE);
  const controller = Object.assign(new CanvasController(), {
    element: () => card,
    size: () => ({ width: 480, height: 320 }),
    measure: () => ({ x: 40, y: 40, width: 200, height: 100 }),
  });
  const apply = vi.fn(() => null);
  let element: ReactElement<HTMLAttributes<HTMLDivElement>> | null = null;
  const Page = () => {
    element = canvasIn(
      Canvas({
        controller,
        artboards: [{ id, tree: parseArtboard(html, { id }), shown: html }],
        view: { x: 0, y: 0, zoom: 1 },
        selection: { artboard: id, oids: ["card01"] },
        select: () => {},
        tool: "move",
        readOnly: false,
        apply,
        editing: null,
        setEditing: () => {},
        canvasClicks: [],
        overlays: [],
        menu: { ask: "Ask", byHand: true, onAction: vi.fn() },
        agents: [],
        badges: new Map(),
      } as unknown as CanvasProps),
    );
    return null;
  };
  renderToStaticMarkup(createElement(Page));
  const on = element!.props;
  const at = (y: number) =>
    ({
      button: 0,
      clientX: 140,
      clientY: y,
      pointerId: 1,
      target: { closest: (selector: string) => (selector === "[data-handle]" ? { getAttribute: () => "s" } : null) },
      preventDefault: () => {},
      nativeEvent: { composedPath: () => [] },
    }) as never;
  on.onPointerDown?.(at(points[0]!));
  for (const y of points.slice(1)) on.onPointerMove?.(at(y));
  on.onPointerUp?.(at(points[points.length - 1]!));
  return { apply, style: card.getAttribute() };
}

describe("a press on the edge of a selected layer", () => {
  it("changes nothing when it is a click, also one that moves a little", () => {
    for (const points of [[140], [140, 142]]) {
      const { apply, style } = dragEdge(...points);
      expect(apply).not.toHaveBeenCalled();
      expect(style).toBe(STYLE);
    }
  });

  it("changes nothing when it is dragged and comes back to where it began", () => {
    const { apply, style } = dragEdge(140, 170, 140);
    expect(apply).not.toHaveBeenCalled();
    expect(style).toBe(STYLE);
  });

  it("changes the layer's size when it is dragged", () => {
    const { apply } = dragEdge(140, 150, 170);
    expect(apply).toHaveBeenCalledExactlyOnceWith(id, [{ op: "styles", oid: "card01", styles: { height: "130px" } }]);
  });
});
