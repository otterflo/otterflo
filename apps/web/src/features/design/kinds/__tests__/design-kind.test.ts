import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { fileTextQuery } from "@/features/files/content";
import type { StorageClient } from "@/lib/storage/client";
import { emptyTree, getNode, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { kindBefore, unknownKinds } from "../design-kind";

/* Which designs a list reads design.json of, to know what they are. */

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "m", name: "Development", kind: "folder" }),
    // Artboards: a design of HTML, without a look into its design.json.
    node({ id: "invite", name: "Invite screen", kind: "folder", parentId: "m", rootId: "m" }),
    node({ id: "invite-json", name: "design.json", parentId: "invite", rootId: "m" }),
    node({ id: "invite-boards", name: "artboards", kind: "folder", parentId: "invite", rootId: "m" }),
    node({ id: "invite-1", name: "Invite your team.html", parentId: "invite-boards", rootId: "m" }),
    // A new design and a model both have only their design.json: it says which is which.
    node({ id: "blank", name: "Blank", kind: "folder", parentId: "m", rootId: "m" }),
    node({ id: "blank-json", name: "design.json", parentId: "blank", rootId: "m" }),
    node({ id: "blank-boards", name: "artboards", kind: "folder", parentId: "blank", rootId: "m" }),
    node({ id: "sensor", name: "Field sensor", kind: "folder", parentId: "m", rootId: "m" }),
    node({ id: "sensor-json", name: "design.json", parentId: "sensor", rootId: "m" }),
    // An old design without the file.
    node({ id: "old", name: "Old.design", kind: "folder", parentId: "m", rootId: "m" }),
  ]),
);

describe("a design whose design.json was just saved", () => {
  it("is what it was, until the new version is read", () => {
    const client = new QueryClient();
    const said = (nodeId: string, version: number, text: string) =>
      client.setQueryData(fileTextQuery({} as StorageClient, "w", nodeId, version).queryKey, { text, version, mediaType: null, contentHash: "" });
    const manifest = { ...getNode(tree, "sensor-json")!, version: 4 };
    expect(kindBefore(client, "w", manifest)).toBeNull();
    said("sensor-json", 2, JSON.stringify({ format: 1, order: [] }));
    said("sensor-json", 3, JSON.stringify({ format: 1, kind: "cad", order: [] }));
    said("blank-json", 9, JSON.stringify({ format: 1, order: [] }));
    expect(kindBefore(client, "w", manifest)).toEqual({ id: "cad" });
    expect(kindBefore(client, "another", manifest)).toBeNull();
  });
});

describe("the kinds of many designs", () => {
  it("are read only where the tree doesn't say them", () => {
    expect(unknownKinds(tree, ["invite", "blank", "sensor", "old", "gone"]).map(([id, manifest]) => [id, manifest.id])).toEqual([
      ["blank", "blank-json"],
      ["sensor", "sensor-json"],
    ]);
  });
});
