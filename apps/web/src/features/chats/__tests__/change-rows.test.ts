import { describe, expect, it } from "vitest";
import { emptyTree, loadTree, type TreeState } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { changedThings, changeRows, designArtboards, measureOf, measureTags, taskFileParts, type Measure } from "../change-rows";
import type { RunFileChange } from "../run-types";

/*
 * What a run changed, as things: a file is itself, a task's file is its task, and the files of one design
 * or one skill are one thing. And the tag that says how much of it changed.
 */

const DROP = "/Marketing/Holiday drop";
const tree: TreeState = loadTree(
  emptyTree,
  fullTree([
    node({ id: "mk", name: "Marketing", kind: "folder", path: "/Marketing" }),
    node({ id: "drop", name: "Holiday drop", kind: "folder", parentId: "mk", rootId: "mk", path: DROP }),
    node({ id: "brief", name: "Launch brief.md", parentId: "drop", rootId: "mk", path: `${DROP}/Launch brief.md` }),
    node({ id: "sheet", name: "Inventory.csv", parentId: "drop", rootId: "mk", path: `${DROP}/Inventory.csv`, mediaType: "text/csv" }),
    node({ id: "book", name: "Budget.xlsx", parentId: "drop", rootId: "mk", path: `${DROP}/Budget.xlsx`, size: 20_000, mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    node({ id: "code", name: "send.ts", parentId: "drop", rootId: "mk", path: `${DROP}/send.ts`, mediaType: "text/plain" }),
    node({ id: "photo", name: "Table.png", parentId: "drop", rootId: "mk", path: `${DROP}/Table.png`, mediaType: "image/png" }),
    node({ id: "tasks", name: "Tasks", kind: "folder", parentId: "mk", rootId: "mk", path: "/Marketing/Tasks" }),
    node({ id: "task", name: "MK-32 Shipping cutoff.md", parentId: "tasks", rootId: "mk", path: "/Marketing/Tasks/MK-32 Shipping cutoff.md" }),
    node({ id: "guide", name: "Gift guide", kind: "folder", parentId: "drop", rootId: "mk", path: `${DROP}/Gift guide` }),
    node({ id: "manifest", name: "design.json", parentId: "guide", rootId: "mk", path: `${DROP}/Gift guide/design.json`, mediaType: "application/json" }),
    node({ id: "boards", name: "artboards", kind: "folder", parentId: "guide", rootId: "mk", path: `${DROP}/Gift guide/artboards` }),
    node({ id: "post", name: "Launch post.html", parentId: "boards", rootId: "mk", path: `${DROP}/Gift guide/artboards/Launch post.html`, mediaType: "text/html" }),
    node({ id: "story", name: "Story.html", parentId: "boards", rootId: "mk", path: `${DROP}/Gift guide/artboards/Story.html`, mediaType: "text/html" }),
    node({ id: "preview", name: "preview.png", parentId: "guide", rootId: "mk", path: `${DROP}/Gift guide/preview.png`, mediaType: "image/png" }),
    node({ id: "skill", name: "Weekly report", kind: "folder", parentId: "drop", rootId: "mk", path: `${DROP}/Weekly report` }),
    node({ id: "skill-md", name: "SKILL.md", parentId: "skill", rootId: "mk", path: `${DROP}/Weekly report/SKILL.md` }),
    node({ id: "skill-py", name: "totals.py", parentId: "skill", rootId: "mk", path: `${DROP}/Weekly report/totals.py`, mediaType: "text/x-python" }),
  ]),
);

const changed = (nodeId: string, more: Partial<RunFileChange> = {}): RunFileChange => ({
  nodeId,
  path: tree.nodes.get(nodeId)?.path ?? `${DROP}/${nodeId}`,
  version: 4,
  baseVersion: 3,
  added: 5,
  removed: 1,
  ...more,
});
const row = (...files: RunFileChange[]) => changeRows(files, tree)[0]!;
const measured = (...files: RunFileChange[]) => measureOf(row(...files), tree);
const says = (measure: Measure, count?: number | null) => measureTags(measure, count).map((tag) => `${tag.tone} ${tag.text}`);

describe("the things a run changed", () => {
  it("are a file, a task, and one for all the files of a design or a skill, in the order they came", () => {
    const rows = changeRows(["brief", "post", "task", "manifest", "skill-py", "sheet", "story", "skill-md"].map((id) => changed(id)), tree);
    expect(rows.map((each) => [each.kind, each.name, each.files.map((file) => file.nodeId)])).toEqual([
      ["file", "Launch brief.md", ["brief"]],
      ["design", "Gift guide", ["post", "manifest", "story"]],
      ["task", "Shipping cutoff", ["task"]],
      ["skill", "Weekly report", ["skill-py", "skill-md"]],
      ["file", "Inventory.csv", ["sheet"]],
    ]);
    expect(rows[1]!.node?.id).toBe("guide");
    expect(rows[1]!.path).toBe(`${DROP}/Gift guide`);
    expect(rows[2]!.taskKey).toBe("MK-32");
  });

  it("leave out the picture Otterflo draws of a design by itself", () => {
    expect(changeRows([changed("post"), changed("preview")], tree).flatMap((each) => each.files.map((file) => file.nodeId))).toEqual(["post"]);
  });

  it("have a task's key and title from its file's name", () => {
    expect(taskFileParts("HC-32 Confirm the shipping cutoff.md")).toEqual({ key: "HC-32", title: "Confirm the shipping cutoff" });
    expect(taskFileParts("hc-7.md")).toEqual({ key: "HC-7", title: "HC-7" });
    expect(taskFileParts("Notes.md")).toBeNull();
  });
});

describe("what gets a card, for one reader", () => {
  const paths = (...ids: string[]) => ids.map((id) => tree.nodes.get(id)?.path ?? `${DROP}/${id}`);

  it("is what is there to open; the rest are names, and nothing says why", () => {
    const { rows, rest } = changedThings(paths("brief", "Old notes.md"), [changed("brief"), changed("gone", { path: `${DROP}/Old plan.md` })], tree);
    expect(rows.map((each) => each.name)).toEqual(["Launch brief.md"]);
    expect(rest).toEqual(["Old plan.md", "Old notes.md"]);
  });

  it("is a file nobody counted, too: it opens, and has no tag", () => {
    const { rows, rest } = changedThings(paths("brief", "sheet"), [], tree);
    expect(rows.map((each) => [each.name, each.files])).toEqual([
      ["Launch brief.md", []],
      ["Inventory.csv", []],
    ]);
    expect(rest).toEqual([]);
    expect(says(measureOf(rows[0]!, tree))).toEqual([]);
  });

  it("is a file once, when its team folder has another name since", () => {
    const { rows, rest } = changedThings(["/Growth/Holiday drop/Launch brief.md"], [changed("brief")], tree);
    expect(rows.map((each) => each.name)).toEqual(["Launch brief.md"]);
    expect(rest).toEqual([]);
  });

  it("is all of it while the folders load", () => {
    const { rows, rest } = changedThings(paths("brief"), [changed("brief")], emptyTree);
    expect(rows.map((each) => [each.name, each.node])).toEqual([["Launch brief.md", null]]);
    expect(rest).toEqual([]);
  });

  it("keeps the card of what this person just took back", () => {
    const gone = changed("gone", { path: `${DROP}/New page.md`, baseVersion: 0 });
    expect(changedThings([gone.path], [gone], tree).rows).toEqual([]);
    expect(changedThings([gone.path], [gone], tree, () => true).rows.map((each) => each.name)).toEqual(["New page.md"]);
  });

  it("names a design that is gone once, by its folder", () => {
    const files = ["artboards/One.html", "artboards/Two.html", "design.json"].map((name) => changed(name, { path: `${DROP}/Old poster/${name}` }));
    expect(changedThings(files.map((file) => file.path), files, tree)).toEqual({ rows: [], rest: ["Old poster"] });
  });
});

describe("the tag of a card, the first that is true", () => {
  it("is New for what the run made: a file, or a design and a skill with the file that makes them one", () => {
    expect(says(measured(changed("brief", { baseVersion: 0 })))).toEqual(["blue New"]);
    expect(says(measured(changed("photo", { baseVersion: 0, added: null, removed: null })))).toEqual(["blue New"]);
    expect(says(measured(changed("post", { baseVersion: 0 }), changed("manifest", { baseVersion: 0 })))).toEqual(["blue New"]);
    expect(says(measured(changed("skill-md", { baseVersion: 0 }), changed("skill-py", { baseVersion: 0 })))).toEqual(["blue New"]);
    // A new screen in a design that was there.
    expect(says(measured(changed("post", { baseVersion: 0 }), changed("manifest")))).toEqual(["blue 1 change"]);
  });

  it("is a number of changes for a page, a sheet and a design", () => {
    const page = measured(changed("brief"));
    expect(page).toMatchObject({ by: "versions", read: "page" });
    expect(says(page, 1)).toEqual(["blue 1 change"]);
    expect(says(page, 3)).toEqual(["blue 3 changes"]);
    expect(measured(changed("sheet"))).toMatchObject({ by: "versions", read: "sheet" });
    // An Excel sheet has no lines, and is read all the same.
    expect(measured(changed("book", { added: null, removed: null }))).toMatchObject({ by: "versions", read: "sheet" });
    // A design's changes are its screens, however much is different in one.
    expect(says(measured(changed("post"), changed("story"), changed("manifest")))).toEqual(["blue 2 changes"]);
    expect(says(measured(changed("post"), changed("manifest")))).toEqual(["blue 1 change"]);
  });

  it("is lines for other text, in green and red", () => {
    expect(says(measured(changed("code", { added: 64, removed: 21 })))).toEqual(["green +64", "red \u221221"]);
    expect(says(measured(changed("code", { added: 3, removed: 0 })))).toEqual(["green +3"]);
    expect(says(measured(changed("skill-py", { added: 10, removed: 2 }), changed("skill-md", { added: 4, removed: 0 })))).toEqual(["green +14", "red \u22122"]);
  });

  it("is Changed when nothing says how much", () => {
    expect(says(measured(changed("photo", { added: null, removed: null })))).toEqual(["blue Changed"]);
    // A page too large to compare, and a design of which only its order changed.
    expect(says(measured(changed("brief", { added: null, removed: null })))).toEqual(["blue Changed"]);
    expect(says(measured(changed("manifest")))).toEqual(["blue Changed"]);
    // Saved again with the same words.
    expect(says(measured(changed("code", { added: 0, removed: 0 })))).toEqual(["blue Changed"]);
  });

  it("isn't there until it is known, and falls back to lines when the versions can't be read", () => {
    const page = measured(changed("brief"));
    expect(says(page)).toEqual([]);
    expect(says(page, null)).toEqual(["green +5", "red \u22121"]);
  });

  it("finds a design's screens, and those of one that is gone by where they were", () => {
    expect(designArtboards(row(changed("post"), changed("manifest"), changed("story")), tree).map((file) => file.nodeId)).toEqual(["post", "story"]);
    const gone = changeRows([changed("x", { path: `${DROP}/Old poster/artboards/One.html` })], tree)[0]!;
    expect(designArtboards(gone, tree)).toHaveLength(1);
  });
});
