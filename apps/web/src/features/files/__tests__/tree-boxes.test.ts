import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TreeRow } from "@otterflo/ui/components/tree";
import { ICON_COLOR_KEYS } from "@/features/icons/icon-set";
import { teamLook, type IconTeam, type TeamLook } from "@/features/icons/team-look";
import { childrenOf, emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { smallDom, type SmallElement } from "@/test/small-dom";
import { explorerRows, HIDDEN_ROW, rowsByTeam } from "../explorer-rows";
import { drawTree, TREE } from "./tree-fixture";

/*
 * Every team folder's rows in the side panel sit in one box of the folder's own faint color; Private's
 * have none. What a box holds is still one tree: a stop for Tab, levels, drops.
 */

const nameOf = (row: SmallElement) => row.querySelector("[data-slot=tree-label]")?.textContent ?? "";

describe("the team folders' boxes", () => {
  const tree = smallDom(drawTree("teams")).querySelector("[role=tree]")!;
  const boxes = tree.querySelectorAll("[data-slot=team-box]");

  it("are one for each folder, in the folder's color, with everything in it", () => {
    expect(boxes.map((box) => nameOf(box.querySelector("[role=treeitem]")!))).toEqual(["General", "Marketing", "Engineering", "Studio"]);
    expect(boxes.map((box) => /--team-box:([^;]+)/.exec(box.getAttribute("style")!)?.[1])).toEqual([
      "light-dark(#F8EFE2, #372E20)",
      "light-dark(#FAE9F3, #392A36)",
      "light-dark(#EEE9FB, #302D3C)",
      // The color of the icon someone picked for it.
      "light-dark(#E5F0EF, #253231)",
    ]);
    // No row outside a box, and the box itself is nothing to a screen reader.
    expect(tree.querySelectorAll("[role=treeitem]").every((row) => boxes.some((box) => box.contains(row)))).toBe(true);
    expect(boxes.every((box) => box.getAttribute("role") === "none")).toBe(true);
    expect(boxes.map((box) => box.querySelectorAll("[role=treeitem]").map(nameOf))[1]).toEqual(expect.arrayContaining(["Spring launch", "Campaigns", "Q1 budget.xlsx", "Plugins"]));
  });

  it("have the folder's own row first, in medium, and the rest one level in", () => {
    for (const box of boxes) {
      const [head, ...rest] = box.querySelectorAll("[role=treeitem]");
      expect(head!.getAttribute("data-box-head")).toBe("");
      expect(head!.getAttribute("class")).toContain("font-medium");
      expect(head!.getAttribute("aria-level")).toBe("1");
      expect(rest.every((row) => row.getAttribute("data-box-head") === null && Number(row.getAttribute("aria-level")) > 1)).toBe(true);
    }
  });

  it("keep one stop for Tab in the whole tree", () => {
    expect(tree.querySelectorAll('[role=treeitem][tabindex="0"]').map(nameOf)).toEqual(["General"]);
  });

  it("keep the labels over projects and over the rest", () => {
    expect(boxes[1]!.querySelectorAll("[data-slot=tree-heading]").map((label) => label.textContent)).toEqual(["Projects", "Not in a project"]);
  });

  it("say where the first files go in one that has none", () => {
    expect(boxes.map((box) => box.textContent.includes("Drop files here"))).toEqual([false, false, false, true]);
  });

  it("still show the files when nothing could be read about the folders, and say so above them", () => {
    const drawn = smallDom(drawTree("teams", { teamsFailed: true }));
    expect(drawn.textContent).toMatch(/^Can't load everything about the team folders\. Try again/);
    expect(drawn.querySelectorAll("[role=treeitem]").map(nameOf)).toEqual(expect.arrayContaining(["General", "Marketing", "Spring launch", "Q1 budget.xlsx"]));
    // Nothing of it in Private, which has no team folders, and nothing when they came.
    expect(smallDom(drawTree("private", { teamsFailed: true })).textContent).not.toContain("Can't load");
    expect(smallDom(drawTree("teams")).textContent).not.toContain("Can't load");
  });

  it("aren't there in Private", () => {
    const own = smallDom(drawTree("private")).querySelector("[role=tree]")!;
    expect(own.querySelectorAll("[data-slot=team-box]")).toEqual([]);
    expect(own.querySelectorAll('[role=treeitem][tabindex="0"]')).toHaveLength(1);
  });
});

describe("what a box holds", () => {
  const roots = ["general", "marketing", "studio"].map((id) => TREE.nodes.get(id)!);
  const open = new Set(["marketing", "studio", "/Marketing/Campaigns"]);
  const groups = rowsByTeam(explorerRows(TREE, roots, open, null, { pluginsFor: () => true, projectLabelsFor: () => true, dropsFor: (root) => root.id === "studio" }));

  it("is every line of its folder, and of a closed one its row alone", () => {
    expect(groups.map((group) => [group.root?.id, group.rows.length > 1])).toEqual([
      ["general", false],
      ["marketing", true],
      ["studio", true],
    ]);
  });
});

describe("the place for a folder's first files", () => {
  const one = loadTree(emptyTree, fullTree([node({ id: "a", name: "Empty", kind: "folder" }), node({ id: "b", name: "Full", kind: "folder" }), node({ id: "b-1", name: "brief.md", parentId: "b", rootId: "b" })]));
  const types = (id: string, options: Parameters<typeof explorerRows>[4], edit: Parameters<typeof explorerRows>[3] = null) => explorerRows(one, [one.nodes.get(id)!], new Set([id]), edit, options).map((row) => row.type);
  const labeled = { projectLabelsFor: () => true, pluginsFor: () => true };

  it("shows in an open folder without files that the person can write in, before its Plugins row", () => {
    expect(types("a", { ...labeled, dropsFor: () => true })).toEqual(["node", "drop", "plugins"]);
    expect(childrenOf(one, "b")).toHaveLength(1);
    expect(types("b", { ...labeled, dropsFor: () => true })).not.toContain("drop");
    expect(types("a", { ...labeled, dropsFor: () => false })).toEqual(["node", "plugins"]);
  });

  it("stays under what is there for somebody who hasn't brought in a file yet, before the Plugins row", () => {
    expect(types("b", { ...labeled, firstFilesFor: () => true })).toEqual(["node", "node", "drop", "plugins"]);
    expect(types("a", { ...labeled, firstFilesFor: () => true, dropsFor: () => true })).toEqual(["node", "drop", "plugins"]);
    const rows = explorerRows(TREE, [TREE.nodes.get("marketing")!], new Set(["marketing"]), null, { ...labeled, firstFilesFor: () => true });
    expect(rows.slice(-2).map((row) => row.type)).toEqual(["drop", "plugins"]);
  });

  it("makes way for the field that names the first one", () => {
    expect(types("a", { ...labeled, dropsFor: () => true }, { mode: "create", parentId: "a", kind: "file" })).toEqual(["node", "create", "plugins"]);
  });
});

/*
 * Contrast, computed as the browser mixes the colors. What the pointer is on is halfway between the box and
 * its selected row; a selected row that has the focus is that color with 5% of the text's color in it.
 */
describe("quiet text in a box", () => {
  type Triple = [number, number, number];
  const linear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  const channels = (hex: string) => [1, 3, 5].map((at) => linear(parseInt(hex.slice(at, at + 2), 16) / 255)) as Triple;
  const oklab = ([r, g, b]: Triple): Triple => {
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const fromOklab = ([l, a, b]: Triple): Triple => {
    const [x, y, z] = [l + 0.3963377774 * a + 0.2158037573 * b, l - 0.1055613458 * a - 0.0638541728 * b, l - 0.0894841775 * a - 1.291485548 * b].map((value) => value ** 3) as Triple;
    return [4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z, -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z, -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z];
  };
  const mix = (from: Triple, to: Triple, part: number): Triple => {
    const [a, b] = [oklab(from), oklab(to)];
    return fromOklab(a.map((value, at) => value * (1 - part) + b[at]! * part) as Triple);
  };
  const luminance = ([r, g, b]: Triple) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const contrast = (one: Triple, other: Triple) => {
    const [low, high] = [luminance(one), luminance(other)].sort((a, b) => a - b);
    return (high! + 0.05) / (low! + 0.05);
  };

  const team = (more: Partial<IconTeam>): IconTeam => ({ icon: "people", color: "indigo", ...more });
  const looks: [string, TeamLook][] = [
    ...["home", "megaphone", "chart", "code", "data", "support", "design", "money", "legal", "briefcase"].map((icon): [string, TeamLook] => [icon, teamLook(team({ icon }))]),
    ...(["indigo", "violet", "magenta", "red", "orange", "saffron"] as const).map((color): [string, TeamLook] => [color, teamLook(team({ color }))]),
    ...ICON_COLOR_KEYS.map((color): [string, TeamLook] => [`picked, ${color}`, teamLook(team({ customIcon: `icon:of-rocket:${color}` }))]),
  ];
  const TEXT = ["#0E0F12", "#F5F5F5"] as const;
  const QUIET = ["#555E6E", "#B4B4B4"] as const;

  it.each(looks)("%s: reads at rest, under the pointer and on a selected row", (_, look) => {
    for (const mode of [0, 1] as const) {
      const [box, selected] = [channels(look.box[mode]), channels(look.selected[mode])];
      const grounds = { box, hover: mix(box, selected, 0.5), selected };
      for (const [name, ground] of Object.entries(grounds)) {
        expect(contrast(channels(QUIET[mode]), ground), `quiet text, ${name}, ${mode ? "dark" : "light"}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(channels(TEXT[mode]), ground), `text, ${name}, ${mode ? "dark" : "light"}`).toBeGreaterThanOrEqual(7);
      }
      // Quiet words wouldn't read on this one, so they take the text's color there.
      const focused = mix(selected, channels(TEXT[mode]), 0.05);
      expect(contrast(channels(TEXT[mode]), focused), `text, selected with the focus, ${mode ? "dark" : "light"}`).toBeGreaterThanOrEqual(7);
    }
  });

  it.each(looks)("%s: a hidden file's dimmed name reads in each of them too", (_, look) => {
    const encoded = (value: number) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);
    /** A color of a row that is see-through as a whole, over the box behind it. */
    const through = (color: Triple, box: Triple, part: number) => color.map((value, at) => linear(encoded(value) * part + encoded(box[at]!) * (1 - part))) as Triple;
    // `faded` is 60%, with every word in the text's color.
    const part = (state: string) => Number(new RegExp(`${state}:opacity-(\\d+)`).exec(HIDDEN_ROW)?.[1] ?? 60) / 100;
    expect(HIDDEN_ROW.split(" ")).toContain("faded");
    for (const mode of [0, 1] as const) {
      const [box, selected, text] = [channels(look.box[mode]), channels(look.selected[mode]), channels(TEXT[mode])];
      const hover = mix(box, selected, 0.5);
      const rows: [string, Triple, number][] = [
        ["at rest", box, 0.6],
        ["under the pointer", hover, part("hover")],
        ["with the focus", hover, part("focus-visible")],
        ["with its menu open", hover, part("data-menu-open")],
        ["selected", selected, part("aria-selected")],
        ["selected with the focus", mix(selected, text, 0.05), part("focus-visible")],
      ];
      for (const [name, ground, seen] of rows) {
        expect(contrast(through(text, box, seen), through(ground, box, seen)), `${name}, ${mode ? "dark" : "light"}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("is no longer quiet on a selected row that has the focus", () => {
    const row = (selected: boolean) => renderToStaticMarkup(createElement(TreeRow, { selected, trailing: createElement("span", { className: "text-muted-foreground" }, "8/14") }, "Spring launch"));
    expect(row(true)).toContain("focus-visible:[&amp;_.text-muted-foreground]:text-foreground");
    expect(row(false)).not.toContain("focus-visible:[&amp;_.text-muted-foreground]:text-foreground");
  });
});
