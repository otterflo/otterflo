import { parseArtboard } from "@otterflo/design";
import { describe, expect, it } from "vitest";
import { ancestorOids, findNode, isAbsolute, isAutoLayout, kindLine, layerRows, parentMap } from "../layer-tree";

const tree = parseArtboard(
  `<div data-artboard data-oid="k3f9x2ab" data-name="Instagram post" style="width: 1080px; height: 1080px; display: flex;">
    <img data-oid="logo01" data-name="Logo" src="../assets/logo.svg" alt="">
    <div data-oid="copy01" style="display: flex; flex-direction: column;">
      <h1 data-oid="head01">Plans that grow with you, every single week of the year</h1>
      <div data-oid="cta001" data-name="CTA" style="padding: 22px;"><span data-oid="lab001">Try it <strong data-oid="str001">free</strong></span></div>
    </div>
    <div data-oid="bg0001" style="position: absolute; inset: 0;"></div>
  </div>`,
  { id: "k3f9x2ab" },
);

const labels = (rows: ReturnType<typeof layerRows>) => rows.map((row) => `${"  ".repeat(row.depth)}${row.node.label}`);

describe("the Layers panel's rows", () => {
  it("shows the artboard and its top layers, with names made up where there are none", () => {
    const rows = layerRows(tree, new Set());
    expect(rows[0]?.node.kind).toBe("artboard");
    expect(rows.map((row) => row.depth)).toEqual([0, 1, 1, 1]);
    expect(rows[1]?.node.label).toBe("Logo");
    expect(rows[1]?.node.kind).toBe("image");
    expect(rows[2]?.expandable).toBe(true);
    expect(rows[2]?.expanded).toBe(false);
  });

  it("opens frames that are expanded; text keeps its inline elements to itself", () => {
    const rows = layerRows(tree, new Set(["copy01", "cta001"]));
    expect(labels(rows)).toHaveLength(6);
    const cta = rows.find((row) => row.node.oid === "cta001");
    expect(cta?.node.kind).toBe("text");
    expect(cta?.expandable).toBe(false);
    expect(rows.some((row) => row.node.oid === "lab001")).toBe(false);
  });

  it("keeps matching layers and their frames when searching", () => {
    const rows = layerRows(tree, new Set(), "plans");
    expect(rows.map((row) => row.node.oid)).toEqual(["k3f9x2ab", "copy01", "head01"]);
  });

  it("knows each layer's parent and the frames above it", () => {
    const parents = parentMap(tree);
    expect(parents.get("k3f9x2ab")).toBeNull();
    expect(parents.get("cta001")).toBe("copy01");
    expect(ancestorOids(parents, "str001")).toEqual(["k3f9x2ab", "copy01", "cta001", "lab001"]);
    expect(findNode(tree, "head01")?.tag).toBe("h1");
    expect(findNode(tree, "nope00")).toBeNull();
  });

  it("describes a layer in the inspector", () => {
    expect(kindLine(findNode(tree, "copy01")!)).toBe("Frame · auto layout");
    expect(kindLine(findNode(tree, "head01")!)).toBe("Text");
    expect(kindLine(tree.root, { width: 1080, height: 1080 })).toBe("Artboard · 1080×1080");
    expect(kindLine(findNode(tree, "bg0001")!)).toBe("Rectangle");
  });

  it("tells auto layout and absolute layers apart", () => {
    expect(isAutoLayout(findNode(tree, "copy01")!)).toBe(true);
    expect(isAutoLayout(findNode(tree, "cta001")!)).toBe(false);
    expect(isAbsolute(findNode(tree, "bg0001")!)).toBe(true);
    expect(isAbsolute(findNode(tree, "head01")!)).toBe(false);
  });
});
