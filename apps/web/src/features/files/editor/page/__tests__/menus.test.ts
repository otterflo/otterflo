import { describe, expect, it } from "vitest";
import type { FileEntry, TreeNode } from "@/lib/tree/tree-state";
import { MentionMenu } from "../mention-menu";
import { SlashMenu } from "../slash-menu";

const file = (id: string, name: string): TreeNode => ({ id, name, kind: "file", parentId: "m", rootId: "m" }) as unknown as TreeNode;

describe("the / menu (W65)", () => {
  const menu = new SlashMenu({
    filePath: () => "/Marketing/launch-plan.md",
    images: () => [
      { node: file("a", "launch-banner.png"), path: "/Marketing/launch-banner.png" },
      { node: file("b", "chart.png"), path: "/Marketing/chart.png" },
    ],
  });

  it("filters blocks, and says so when nothing matches", () => {
    expect(menu.items("quo").map((item) => (item.kind === "block" ? item.block.id : item.kind))).toEqual(["quote"]);
    expect(menu.items("zzz")).toEqual([{ kind: "empty", label: "No blocks match “zzz”" }]);
  });

  it("lists the folder's images once Image is picked", () => {
    menu.imagesMode = true;
    expect(menu.items("").map((item) => (item.kind === "image" ? item.node.name : item.kind))).toEqual(["launch-banner.png", "chart.png"]);
    expect(menu.items("char").map((item) => (item.kind === "image" ? item.node.name : item.kind))[0]).toBe("chart.png");
    expect(menu.items("zzz")).toEqual([{ kind: "empty", label: "No images match “zzz”" }]);
    menu.hide();
    expect(menu.imagesMode).toBe(false);
  });
});

describe("@ in a page (W65)", () => {
  const entries: FileEntry[] = [
    { node: file("self", "launch-plan.md"), path: "/Marketing/launch-plan.md" },
    { node: file("p1", "pricing-page.md"), path: "/Marketing/launch/pricing-page.md" },
    { node: file("p2", "pricing-faq.md"), path: "/Marketing/pricing-faq.md" },
    { node: file("l", "leads.csv"), path: "/Sales/leads.csv" },
  ];
  const menu = new MentionMenu({
    files: () => entries,
    filePath: () => "/Marketing/launch-plan.md",
    self: () => "self",
    displayName: (node) => node.name.replace(/\.md$/, ""),
  });

  it("finds files by their shown name, leaving the page itself out", () => {
    expect(menu.items("pric").map((entry) => entry.node.id)).toEqual(["p2", "p1"]);
    expect(menu.items("").map((entry) => entry.node.id)).toEqual(["p1", "p2", "l"]);
    expect(menu.items("sales").map((entry) => entry.node.id)).toEqual(["l"]);
  });
});
