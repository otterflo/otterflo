import { parseArtboard } from "@otterflo/design";
import { createElement, type HTMLAttributes, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesignApi } from "../../extensions";
import { Canvas, type CanvasProps } from "../canvas";
import { CanvasController } from "../canvas-controller";
import { canvasIn } from "./canvas-element";

const id = "k3f9x2ab";
const html = `<div data-artboard data-oid="${id}" data-name="Sign in" style="width: 480px; height: 320px;">
  <h1 data-oid="head01" data-name="Headline">Welcome back</h1>
  <div data-oid="card01" data-name="Card"><p data-oid="line01" data-name="Line">Sign in to go on.</p></div>
</div>`;

/** An element on an event's path: as much of one as the canvas asks about. */
class Drawn {
  readonly attributes: Record<string, string>;
  constructor(attributes: Record<string, string>) {
    this.attributes = attributes;
  }
  getAttribute(name: string) {
    return this.attributes[name] ?? null;
  }
}
const oid = (value: string) => new Drawn({ "data-oid": value });
const host = new Drawn({ "data-artboard-host": id });
const canvas = new Drawn({ "aria-label": "Canvas" });
const HEADLINE = [oid("head01"), oid(id), host, canvas];
const LINE = [oid("line01"), oid("card01"), oid(id), host, canvas];
const EMPTY = [canvas];
const EDGE = [new Drawn({ "data-handle": "s" }), canvas];

/** What the browser gives a handler for an event with this path, innermost first. */
const eventOn = (path: Drawn[], at = 40) =>
  ({
    button: 0,
    clientX: at,
    clientY: at,
    pointerId: 1,
    target: { closest: (selector: string) => path.find((item) => item.getAttribute(selector.slice(1, -1)) !== null) ?? null },
    preventDefault: vi.fn(),
    nativeEvent: { composedPath: () => path },
  }) as never;

/** The canvas's element as React puts it on the page, with its handlers and what they call. */
function drawCanvas(props: Partial<CanvasProps> = {}) {
  const calls = { select: vi.fn(), setEditing: vi.fn(), takeKeyboard: vi.fn() };
  let element: ReactElement<HTMLAttributes<HTMLDivElement>> | null = null;
  const Page = () => {
    element = canvasIn(
      Canvas({
        controller: new CanvasController(),
        api: {} as DesignApi,
        artboards: [{ id, tree: parseArtboard(html, { id }), shown: html }],
        css: "",
        view: { x: 0, y: 0, zoom: 1 },
        setView: () => {},
        selection: { artboard: null, oids: [] },
        select: calls.select,
        tool: "move",
        setTool: () => {},
        readOnly: false,
        apply: () => null,
        editing: null,
        setEditing: calls.setEditing,
        panning: false,
        canvasClicks: [],
        overlays: [],
        menu: { ask: "Ask", byHand: true, onAction: vi.fn() },
        agents: [],
        badges: new Map(),
        createArtboard: () => {},
        layoutKey: 0,
        onPointerDownCapture: calls.takeKeyboard,
        ...props,
      }),
    );
    return null;
  };
  renderToStaticMarkup(createElement(Page));
  const on = element!.props;
  return {
    ...calls,
    press: (path: Drawn[], at?: number) => {
      on.onPointerDownCapture?.(eventOn(path, at));
      on.onPointerDown?.(eventOn(path, at));
    },
    /** A press that something drawn on the canvas, such as a comment's pin, keeps for itself. */
    pressKept: (path: Drawn[]) => on.onPointerDownCapture?.(eventOn(path)),
    /** The canvas captured the pointer on the press, so the browser sends it the double click, not what is under it. */
    doubleClick: () => on.onDoubleClick?.(eventOn([canvas])),
  };
}

beforeEach(() => vi.stubGlobal("Element", Drawn));
afterEach(() => vi.unstubAllGlobals());

describe("a double click on the canvas", () => {
  it("edits the text under it", () => {
    const page = drawCanvas({ selection: { artboard: id, oids: ["head01"] } });
    page.press(HEADLINE);
    page.doubleClick();
    expect(page.setEditing).toHaveBeenCalledExactlyOnceWith({ artboard: id, oid: "head01" });
  });

  it("goes into a selected card, and edits the text there", () => {
    const page = drawCanvas({ selection: { artboard: id, oids: ["card01"] } });
    page.press(LINE);
    page.doubleClick();
    expect(page.select).toHaveBeenLastCalledWith({ artboard: id, oids: ["line01"] });
    expect(page.setEditing).toHaveBeenCalledExactlyOnceWith({ artboard: id, oid: "line01" });
  });

  it("goes by the last press, wherever the one before it was", () => {
    const page = drawCanvas({ selection: { artboard: id, oids: ["head01"] } });
    page.press(HEADLINE);
    page.press(EMPTY);
    page.doubleClick();
    expect(page.setEditing).not.toHaveBeenCalled();
  });

  it("edits a small text whose edges cover it once it is selected: they get the second press", () => {
    const page = drawCanvas({ selection: { artboard: id, oids: ["head01"] } });
    page.press(HEADLINE, 40);
    page.press(EDGE, 41);
    page.doubleClick();
    expect(page.setEditing).toHaveBeenCalledExactlyOnceWith({ artboard: id, oid: "head01" });
  });

  it("on the edge of what is selected is on that, not on what was pressed before", () => {
    const page = drawCanvas({ selection: { artboard: id, oids: ["card01"] } });
    page.press(LINE, 40);
    page.press(EDGE, 90);
    page.press(EDGE, 90);
    page.doubleClick();
    expect(page.select.mock.calls).toEqual([[{ artboard: id, oids: ["card01"] }]]);
    expect(page.setEditing).not.toHaveBeenCalled();
  });

  it("only selects for someone who can't change the design", () => {
    const page = drawCanvas({ selection: { artboard: id, oids: ["card01"] }, readOnly: true });
    page.press(LINE);
    page.doubleClick();
    expect(page.select).toHaveBeenLastCalledWith({ artboard: id, oids: ["line01"] });
    expect(page.setEditing).not.toHaveBeenCalled();
  });

  it("is on nothing of the design when a comment's pin kept its press", () => {
    const page = drawCanvas({ selection: { artboard: id, oids: ["head01"] } });
    page.press(HEADLINE);
    page.pressKept([new Drawn({ "aria-label": "Comment 1 by Alex Morgan" }), canvas]);
    page.doubleClick();
    expect(page.setEditing).not.toHaveBeenCalled();
  });
});

describe("a press while a text is being edited", () => {
  const editing = { artboard: id, oid: "head01" };

  it("in the text moves its cursor: the canvas leaves the keyboard with it", () => {
    const page = drawCanvas({ selection: { artboard: id, oids: ["head01"] }, editing });
    page.press(HEADLINE);
    expect(page.takeKeyboard).not.toHaveBeenCalled();
    expect(page.select).not.toHaveBeenCalled();
  });

  it("anywhere else ends the edit: the canvas takes the keyboard", () => {
    for (const path of [LINE, EMPTY]) {
      const page = drawCanvas({ selection: { artboard: id, oids: ["head01"] }, editing });
      page.press(path);
      expect(page.takeKeyboard).toHaveBeenCalledOnce();
      expect(page.select).not.toHaveBeenCalled();
    }
  });
});
