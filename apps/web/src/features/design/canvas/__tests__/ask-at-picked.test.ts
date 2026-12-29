import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { smallDom } from "@/test/small-dom";
import type { DesignApi } from "../../extensions";
import { Canvas } from "../canvas";
import { CanvasController } from "../canvas-controller";

describe("the box at what is picked", () => {
  it("lies beside the canvas's element, so a press in it never picks or moves what is under it", () => {
    const none = () => {};
    const html = renderToStaticMarkup(
      createElement(Canvas, {
        controller: new CanvasController(),
        api: {} as DesignApi,
        artboards: [],
        css: "",
        view: { x: 0, y: 0, zoom: 1 },
        setView: none,
        selection: { artboard: null, oids: [] },
        select: none,
        tool: "move",
        setTool: none,
        readOnly: false,
        apply: () => null,
        editing: null,
        setEditing: none,
        panning: false,
        canvasClicks: [],
        overlays: [],
        agents: [],
        badges: new Map(),
        createArtboard: none,
        menu: { ask: "Ask for a change", byHand: false, onAction: none },
        layoutKey: 0,
        atPicked: () => createElement("form", { "aria-label": "Ask" }),
      }),
    );
    const dom = smallDom(html);
    expect(dom.querySelector("form")).not.toBeNull();
    expect(dom.querySelector("[role=application]")).not.toBeNull();
    expect(dom.querySelector("form")!.closest("[role=application]")).toBeNull();
  });
});
