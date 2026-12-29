import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aboutForTests } from "@/features/chats/beside/about";
import { blankPage, type BlankPage } from "@/features/chats/beside/__tests__/blank-page";
import type { Team } from "@/lib/api/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";

/** A folder with nothing in it: what it says, how files get into it, and what somebody sees who can only read there. */

const { upload, writable, tree, icons } = vi.hoisted(() => ({
  upload: vi.fn(async () => []),
  writable: { now: true },
  tree: { now: null as unknown },
  icons: new Map<string, string>(),
}));
vi.mock("../use-file-actions", () => ({ useFileActions: () => ({ upload }) }));
vi.mock("../use-teams", () => ({ useCanWrite: () => () => writable.now }));
vi.mock("../editor/file-bar", () => ({
  useFolderPlaces: (folder: { name: string }) => [{ label: folder.name }],
  FileTop: ({ places }: { places: Array<{ label: string }> }) => createElement("header", null, places.map(({ label }) => label).join(" / ")),
}));
vi.mock("@/lib/storage/workspace-storage", async (original) => ({ ...(await original<typeof import("@/lib/storage/workspace-storage")>()), useTreeState: () => tree.now }));
vi.mock("@/features/icons", async (original) => ({ ...(await original<typeof import("@/features/icons")>()), useNodeIcon: (id: string) => icons.get(id) ?? null }));
vi.mock("@otterflo/ui/components/kbd", async (original) => ({
  ...(await original<typeof import("@otterflo/ui/components/kbd")>()),
  ShortcutScope: ({ page, children, ...props }: { page?: boolean; children?: ReactNode }) => createElement("main", { ...props, "data-page": page }, children),
}));

const { EmptyFolder } = await import("../empty-folder");

const MARKETING = { id: "t-marketing", name: "Marketing", key: "MKT", color: "magenta", icon: "megaphone", rootId: "r-marketing", isGeneral: false, memberCount: 4, isMember: true } as Team;
const STATE = loadTree(
  emptyTree,
  fullTree([
    node({ id: "r-marketing", kind: "folder", name: "Marketing" }),
    node({ id: "n-campaigns", kind: "folder", name: "Campaigns", path: "/Marketing/Campaigns", parentId: "r-marketing", rootId: "r-marketing" }),
  ]),
);

let page: BlankPage;
beforeEach(() => {
  page = blankPage();
  upload.mockClear();
  writable.now = true;
  tree.now = STATE;
  icons.clear();
});
afterEach(() => page.leave());

const open = async (id: string) => {
  await page.draw(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(EmptyFolder, { folder: STATE.nodes.get(id)!, team: MARKETING })));
  return page.body.querySelector("main")!;
};
type Part = NonNullable<ReturnType<BlankPage["body"]["querySelector"]>>;
/** Hands an event straight to what a part listens with: React keeps its props on the element, under a key of its own. */
const does = (part: Part, name: string, event: object = {}) => {
  const key = Object.keys(part).find((each) => each.startsWith("__reactProps"))!;
  const listener = (part as unknown as Record<string, Record<string, ((event: object) => void) | undefined>>)[key]![name];
  return page.after(() => listener?.(event));
};
const drag = (types: string[], files: File[] = []) => ({ dataTransfer: { types, files, dropEffect: "none" }, preventDefault: vi.fn(), currentTarget: { contains: () => false }, relatedTarget: null });
const buttons = () => page.body.querySelectorAll("button").map((button) => button.textContent);
const FILES = [new File(["a"], "prices.csv"), new File(["b"], "plan.md")];

describe("an empty folder", () => {
  it("says so by its name, and has where it is on top", async () => {
    await open("r-marketing");
    expect(page.body.querySelector("h1")!.textContent).toBe("Nothing in Marketing yet");
    expect(page.body.querySelector("header")!.textContent).toBe("Marketing");
    expect(buttons()).toEqual(["Upload files"]);
    await open("n-campaigns");
    expect(page.body.querySelector("h1")!.textContent).toBe("Nothing in Campaigns yet");
  });

  it("has a new chat beside it work in its team folder", async () => {
    await open("n-campaigns");
    expect(aboutForTests.folder()).toBe("r-marketing");
    expect(aboutForTests.get()).toBeNull();
  });

  it("puts the files that are picked in it", async () => {
    await open("n-campaigns");
    const input = page.body.querySelector("input")!;
    await does(input, "onChange", { target: { files: FILES, value: "prices.csv" } });
    expect(upload.mock.calls).toEqual([["n-campaigns", FILES]]);
    await does(input, "onChange", { target: { files: [], value: "" } });
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("takes files dropped anywhere on it, and shows that it would", async () => {
    const main = await open("r-marketing");
    const over = drag(["Files"]);
    await does(main, "onDragOver", over);
    expect(over.preventDefault).toHaveBeenCalled();
    expect(main.hasAttribute("data-over")).toBe(true);
    await does(main, "onDragLeave", over);
    expect(main.hasAttribute("data-over")).toBe(false);
    await does(main, "onDragOver", over);
    await does(main, "onDrop", drag(["Files"], FILES));
    expect(upload.mock.calls).toEqual([["r-marketing", FILES]]);
    expect(main.hasAttribute("data-over")).toBe(false);
  });

  it("leaves alone what isn't a file from the computer", async () => {
    const main = await open("r-marketing");
    const row = drag(["application/x-otterflo-node"]);
    await does(main, "onDragOver", row);
    await does(main, "onDrop", row);
    expect(row.preventDefault).not.toHaveBeenCalled();
    expect(main.hasAttribute("data-over")).toBe(false);
    expect(upload).not.toHaveBeenCalled();
  });

  it("offers nothing to somebody who can only read there", async () => {
    writable.now = false;
    const main = await open("r-marketing");
    expect(page.body.querySelector("h1")!.textContent).toBe("Nothing in Marketing yet");
    expect(page.body.querySelector("p")).toBeNull();
    expect(buttons()).toEqual([]);
    const over = drag(["Files"], FILES);
    await does(main, "onDragOver", over);
    await does(main, "onDrop", over);
    expect(over.preventDefault).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
  });

  it("is drawn with the icon somebody picked for it", async () => {
    await open("n-campaigns");
    const plain = page.body.querySelectorAll("svg").length;
    icons.set("n-campaigns", "🚀");
    await open("n-campaigns");
    expect(page.body.textContent).toContain("🚀");
    expect(page.body.querySelectorAll("svg").length).toBeLessThan(plain);
  });
});
