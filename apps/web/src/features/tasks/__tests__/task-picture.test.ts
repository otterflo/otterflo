import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { pictureOf } from "../task-picture";

const folder = (id: string, name: string, parentId: string | null = "team") => node({ id, name, kind: "folder", parentId });
const tree = loadTree(
  emptyTree,
  fullTree([
    folder("team", "Product", null),
    folder("empty", "Empty screen"),
    folder("empty-boards", "artboards", "empty"),
    folder("cards", "Billing cards"),
    folder("cards-boards", "artboards", "cards"),
    node({ id: "cards-1", name: "a1.html", kind: "file", parentId: "cards-boards" }),
    folder("case", "Speaker case"),
    node({ id: "case-picture", name: "preview.png", kind: "file", parentId: "case", size: 2000 }),
  ]),
);

describe("the picture on a task's card", () => {
  it("is of the design the task names, before those linked to it", () => {
    expect(pictureOf({ design: "/Product/Billing cards", designs: ["case"] }, tree)).toBe("cards");
    expect(pictureOf({ designs: ["case", "cards"] }, tree)).toBe("case");
  });

  it("leaves out a design with nothing to draw, and one the person can't open", () => {
    expect(pictureOf({ design: "/Product/Empty screen", designs: ["elsewhere", "cards"] }, tree)).toBe("cards");
    expect(pictureOf({ design: "/Secret/Plan", designs: ["elsewhere", "empty"] }, tree)).toBeNull();
    expect(pictureOf({}, tree)).toBeNull();
  });
});
