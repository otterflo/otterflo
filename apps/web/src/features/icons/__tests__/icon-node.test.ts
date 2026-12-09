import { describe, expect, it } from "vitest";
import { iconNodeId } from "../icon-node";

describe("iconNodeId", () => {
  it("keeps a project's icon on its folder, so project.md shows the same one", () => {
    expect(iconNodeId({ id: "file", parentId: "folder" }, "project")).toBe("folder");
    expect(iconNodeId({ id: "file", parentId: "folder" }, "task")).toBe("file");
    expect(iconNodeId({ id: "root", parentId: null }, "project")).toBe("root");
  });
});
