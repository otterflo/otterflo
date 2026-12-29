import { beforeEach, describe, expect, it, vi } from "vitest";
import { send } from "@/test/handlers";
import { smallDom, type SmallElement } from "@/test/small-dom";
import { nodeIdAt } from "../explorer-rows";

/*
 * Files from the computer, let go on the team folders: what is in a team folder's box is that folder's, also
 * where there is no row, and a folder the person can only read takes nothing. Neither ends up in General,
 * which everyone can open.
 */

vi.mock("react/jsx-runtime", async (original) => (await import("@/test/handlers")).numbered(await original()));
vi.mock("react/jsx-dev-runtime", async (original) => (await import("@/test/handlers")).numbered(await original()));
const { uploaded, readOnly } = vi.hoisted(() => ({ uploaded: [] as string[], readOnly: new Set<string>() }));
vi.mock("../use-file-actions", () => ({
  useFileActions: () => ({
    upload: async (folder: string) => {
      uploaded.push(folder);
      return [];
    },
  }),
}));
vi.mock("../use-teams", async (original) => ({ ...(await original<typeof import("../use-teams")>()), useCanWrite: () => (root: string) => !readOnly.has(root) }));

const { drawTree, PRIVATE } = await import("./tree-fixture");
const nameOf = (row: SmallElement | null) => row?.querySelector("[data-slot=tree-label]")?.textContent ?? "";
const boxIn = (drawn: SmallElement, name: string) => drawn.querySelectorAll("[data-slot=team-box]").find((each) => nameOf(each.querySelector("[role=treeitem]")) === name)!;
const row = (within: SmallElement, name: string) => within.querySelectorAll("[role=treeitem]").find((each) => nameOf(each) === name)!;
const teams = smallDom(drawTree("teams"));
const [general, marketing, engineering, studio] = ["General", "Marketing", "Engineering", "Studio"].map((name) => boxIn(teams, name)) as [SmallElement, SmallElement, SmallElement, SmallElement];

/** A file from the computer goes over `place` and is let go there, which a browser only does where the drag was taken. */
function letGo(place: SmallElement): string[] {
  const dataTransfer = { types: ["Files"], files: [{ name: "plan.pdf" }], getData: () => "", dropEffect: "copy" };
  const over = send(place, "onDragOver", { dataTransfer });
  if (over.defaultPrevented && dataTransfer.dropEffect !== "none") send(place, "onDrop", { dataTransfer });
  return uploaded.splice(0);
}

beforeEach(() => readOnly.clear());

describe("a file let go on the team folders", () => {
  it("lands in the folder whose box it is on, at its edge too", () => {
    expect([general, marketing, engineering, studio].flatMap(letGo)).toEqual(["general", "marketing", "engineering", "studio"]);
  });

  it("lands there on the lines that are no file or folder: Plugins, a label, a database", () => {
    expect(letGo(row(marketing, "Plugins"))).toEqual(["marketing"]);
    expect(letGo(row(engineering, "Orders"))).toEqual(["engineering"]);
    const [projects, rest] = marketing.querySelectorAll("[data-slot=tree-heading]");
    expect(letGo(rest!)).toEqual(["marketing"]);
    // This label stands for a folder.
    expect(letGo(projects!)).toEqual(["/Marketing/projects"]);
  });

  it("lands in the folder under it, and beside a file, a design or a skill", () => {
    expect(letGo(row(marketing, "Campaigns"))).toEqual(["/Marketing/Campaigns"]);
    expect(letGo(row(marketing, "Q1 budget.xlsx"))).toEqual(["/Marketing/Campaigns"]);
    for (const name of ["Marketing", "Brief.docx", "Homepage", "Write a post"]) expect(letGo(row(marketing, name)), name).toEqual(["marketing"]);
  });

  it("lands in an empty folder on its place for files", () => {
    const place = studio.querySelectorAll("button").find((each) => each.textContent === "Drop files here")!;
    expect(letGo(place)).toEqual(["studio"]);
  });

  it("lands nowhere in a folder the person can only read", () => {
    readOnly.add("engineering");
    const only = boxIn(smallDom(drawTree("teams")), "Engineering");
    for (const place of [only, ...["Engineering", "setup.sh", "Orders", "Plugins"].map((name) => row(only, name))]) expect(letGo(place), nameOf(place)).toEqual([]);
    // It answers with no: a page that says nothing makes way for the file itself.
    const dataTransfer = { types: ["Files"], dropEffect: "copy" };
    expect(send(row(only, "Engineering"), "onDragOver", { dataTransfer }).defaultPrevented).toBe(true);
    expect(dataTransfer.dropEffect).toBe("none");
  });

  it("lands nowhere while it isn't known yet which folder is which", () => {
    const drawn = smallDom(drawTree("teams", { teamsLoading: true }));
    const shapes = drawn.querySelector("[role=status]")!;
    expect(shapes.getAttribute("aria-label")).toBe("Loading files");
    expect(letGo(shapes)).toEqual([]);
    const dataTransfer = { types: ["Files"], dropEffect: "copy" };
    expect(send(shapes, "onDragOver", { dataTransfer }).defaultPrevented).toBe(true);
    expect(dataTransfer.dropEffect).toBe("none");
  });

  it("is moved the same way when it is a row of the tree", () => {
    const dataTransfer = { types: ["application/x-otterflo-node"], dropEffect: "none" };
    for (const place of [studio, studio.querySelector("[data-slot=drop-row]")!, row(marketing, "Plugins")]) {
      dataTransfer.dropEffect = "none";
      send(place, "onDragOver", { dataTransfer });
      expect(dataTransfer.dropEffect).toBe("move");
    }
  });

  it("lands in Private anywhere in Private", () => {
    const own = smallDom(drawTree("private")).querySelector("[role=tree]")!;
    expect(letGo(own)).toEqual([PRIVATE]);
    expect(letGo(row(own, "Trips"))).toEqual(["/Private/Trips"]);
  });
});

describe("the menu of a place in the tree", () => {
  it("is its row's, else that of the team folder whose box it is in", () => {
    const at = (place: SmallElement) => nodeIdAt(place as unknown as Element);
    expect(at(row(marketing, "Brief.docx").querySelector("[data-slot=tree-label]")!)).toBe("/Marketing/Brief.docx");
    expect(at(marketing)).toBe("marketing");
    expect(at(row(marketing, "Plugins"))).toBe("marketing");
    expect(at(teams.querySelector("[role=tree]")!)).toBeNull();
  });
});

describe("the boxes of the team folders", () => {
  it("leave no place between them that is no folder's", () => {
    // 4px apart, each reaches 2px over; and 8px to the panel's edges, which is the list's own padding.
    expect(teams.querySelector("[role=tree]")!.getAttribute("class")).toContain("gap-1");
    for (const each of [general, marketing, engineering, studio]) expect(each.getAttribute("class")).toContain("before:absolute before:-inset-x-2 before:-inset-y-0.5");
  });
});
