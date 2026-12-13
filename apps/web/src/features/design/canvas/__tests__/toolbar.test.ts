import { applyOps, parseArtboard } from "@otterflo/design";
import { TooltipProvider } from "@otterflo/ui/components/tooltip";
import { createElement, type ComponentProps, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { selectedLayer, setStyles } from "../../inspector/selected";
import { findNode } from "../../layers/layer-tree";
import { CanvasController } from "../canvas-controller";
import { SelectionToolbar, textStyleChange, textStyleOf } from "../selection-toolbar";
import { DesignToolbar } from "../toolbar";

const id = "k3f9x2ab";
const html = `<div data-artboard data-oid="${id}" style="width: 480px; height: 320px;">
  <h1 data-oid="head01" data-name="Headline" style="font-size: 40px; font-weight: 700;">Headline</h1>
  <p data-oid="body01" style="font-size: 14px;">Body</p>
</div>`;
const tree = parseArtboard(html, { id });
const render = (element: ReactElement) => renderToStaticMarkup(createElement(TooltipProvider, null, element));
const controller = new CanvasController();
type Api = ComponentProps<typeof SelectionToolbar>["api"];
const api: Api = {
  design: {
    nodeId: "design",
    path: "/Product/Design",
    name: "Design",
    manifestNodeId: null,
    manifest: { format: 1, order: [id], bindings: {} },
    artboards: [{ id, nodeId: "cover", version: 1, html, tree }],
    kit: null,
    kitPath: "",
    assetUrl: () => undefined,
  },
  selection: { artboard: id, oids: ["head01"] },
  readOnly: false,
  tool: "move",
  apply: () => {},
};
const selection = (overrides: Partial<Api> = {}) => render(createElement(SelectionToolbar, { api: { ...api, ...overrides }, controller }));

describe("the design canvas toolbar", () => {
  it("keeps tools, zoom and extension actions reachable in the compact view", () => {
    const page = render(createElement(DesignToolbar, {
      panels: { open: "inspector", toggle: () => {} },
      readOnly: true,
      tool: "move",
      zoom: 0.5,
      onTool: () => {},
      onZoom: () => {},
      actions: "Export",
    }));
    for (const name of ["Artboards and layers", "Inspector", "Move", "Frame", "Text", "Rectangle", "Image", "Comment", "Zoom"]) {
      expect(page).toContain(`aria-label="${name}"`);
    }
    expect(page).toContain("50%");
    expect(page).toContain("Export");
    const buttons = page.match(/<button\b[^>]*>/g) ?? [];
    for (const name of ["Frame", "Text", "Rectangle", "Image"]) {
      expect(buttons.find((button) => button.includes(`aria-label="${name}"`))).toMatch(/ (?:disabled=""|aria-disabled="true")/);
    }
    for (const name of ["Move", "Comment"]) {
      expect(buttons.find((button) => button.includes(`aria-label="${name}"`))).not.toMatch(/ (?:disabled=""|aria-disabled="true")/);
    }
  });

  it("shows the selected text and its current size only when a single text layer can be edited", () => {
    const page = selection();
    expect(page).toContain('aria-label="Headline"');
    expect(page).toContain("40 px");
    expect(page).toContain('aria-label="Bold"');
    expect(page).toContain('aria-label="Italic"');
    expect(page).toContain('aria-pressed="true"');
    expect(selection({ readOnly: true })).toBe("");
    expect(selection({ tool: "comment" })).toBe("");
    expect(selection({ selection: { artboard: id, oids: [id] } })).toBe("");
    expect(selection({ selection: { artboard: id, oids: ["head01", "body01"] } })).toBe("");
    expect(selection({ selection: { artboard: null, oids: [] } })).toBe("");
  });

  it("uses the existing design edit path and only changes the selected text", () => {
    const style = textStyleOf({ fontSize: "40px", fontWeight: "700", fontStyle: "normal" });
    const selected = selectedLayer(api)!;
    let result = html;
    for (const action of ["larger", "bold", "italic"] as const) {
      const apply: Api["apply"] = (artboard, ops) => {
        result = applyOps(result, ops, { id: artboard }).html;
      };
      setStyles({ apply }, selected, textStyleChange(style, action)!);
    }
    const updated = parseArtboard(result, { id });
    expect(findNode(updated, "head01")?.styles).toMatchObject({ "font-size": "41px", "font-weight": "400", "font-style": "italic" });
    expect(findNode(updated, "body01")?.styles).toEqual(findNode(tree, "body01")?.styles);
  });

  it("respects the inspector's one pixel minimum and avoids guessing relative font sizes", () => {
    const style = textStyleOf({ fontSize: "1.4px", fontWeight: "bold", fontStyle: "oblique 12deg" });
    expect(style).toEqual({ size: 1.4, bold: true, italic: true });
    expect(textStyleChange(style, "smaller")).toEqual({ "font-size": "1px" });
    expect(textStyleChange({ ...style, size: 1 }, "smaller")).toBeNull();
    expect(textStyleChange({ ...style, size: null }, "larger")).toBeNull();
    expect(textStyleChange(style, "italic")).toEqual({ "font-style": "normal" });
  });
});

