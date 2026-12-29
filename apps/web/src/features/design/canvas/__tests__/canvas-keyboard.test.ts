import { createElement, type HTMLAttributes, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Canvas, type CanvasProps } from "../canvas";
import { CanvasController } from "../canvas-controller";
import { canvasIn } from "./canvas-element";

/** Whether the browser may hand the keyboard to what this press is on: it does unless the canvas says no. */
function keyboardMoves({ on, editing = null }: { on: string; editing?: CanvasProps["editing"] }): boolean {
  let element: ReactElement<HTMLAttributes<HTMLDivElement>> | null = null;
  const Page = () => {
    element = canvasIn(
      Canvas({
        controller: new CanvasController(),
        artboards: [],
        view: { x: 0, y: 0, zoom: 1 },
        selection: { artboard: null, oids: [] },
        tool: "move",
        readOnly: false,
        editing,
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
  const preventDefault = vi.fn();
  const target = { closest: (selector: string) => (selector.split(", ").includes(on) ? {} : null) };
  element!.props.onMouseDown?.({ target, preventDefault } as never);
  return preventDefault.mock.calls.length === 0;
}

describe("the keyboard when the canvas is pressed", () => {
  it("stays where the press put it: with the canvas, or with a new comment's field", () => {
    // A drawing is in a shadow root: from the page, a press on a drawn button is on the artboard's host.
    expect(keyboardMoves({ on: "[data-artboard-host]" })).toBe(false);
  });

  it("goes to a comment's pin, which is a button of the app's own", () => {
    expect(keyboardMoves({ on: "button" })).toBe(true);
  });

  it("stays with a text being edited, whose cursor the press moves", () => {
    expect(keyboardMoves({ on: "[data-artboard-host]", editing: { artboard: "k3f9x2ab", oid: "head01" } })).toBe(true);
  });
});
