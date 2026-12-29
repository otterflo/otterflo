import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACME, appAt, chatId, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { filesStore } from "@/features/files/files-store";
import { HOME_ID } from "@/features/files/home/home-tab";
import type { TreeNode, TreeState } from "@/lib/tree/tree-state";
import { isAwayFromHome, useHomePage, type HomePlace } from "../home-page";

const folder = (id: string): TreeNode => ({
  id,
  parentId: null,
  rootId: id,
  kind: "folder",
  name: id,
  path: `/${id}`,
  updatedAt: "2026-12-08T09:00:00Z",
  updatedBy: { userId: "u-alex", name: "Alex Morgan", agent: null, runId: null },
});
const plan: TreeNode = { ...folder("plan"), parentId: "sales", rootId: "sales", kind: "file", name: "plan.md" };
const tree: TreeState = {
  loaded: true,
  cursor: null,
  nodes: new Map([folder("sales"), folder("legal"), plan].map((node) => [node.id, node])),
  children: new Map<string | null, ReadonlySet<string>>([
    [null, new Set(["sales", "legal"])],
    ["sales", new Set(["plan"])],
  ]),
};

/** Home's own page, or what is changed about it. */
const place = (change: Partial<Omit<HomePlace, "files">> & { file?: string; selectedId?: string } = {}): HomePlace => ({
  path: change.path ?? "/",
  chatId: change.chatId,
  tree: "tree" in change ? change.tree! : tree,
  files: { tabs: { tabs: ["plan"], active: change.file ?? null, preview: null }, selectedId: change.selectedId ?? HOME_ID },
});

describe("Home's own page", () => {
  it("is what Home shows with no file and no chat open, whatever its tabs keep", () => {
    expect(isAwayFromHome(place())).toBe(false);
  });

  it("isn't there with a file or a chat open, on the Guide or on a skill's page", () => {
    expect(isAwayFromHome(place({ file: "plan", selectedId: "plan" }))).toBe(true);
    // A file whose address hasn't followed yet, and one that has.
    expect(isAwayFromHome(place({ file: "plan", path: "/files/plan-1" }))).toBe(true);
    expect(isAwayFromHome(place({ chatId: "c-1" }))).toBe(true);
    expect(isAwayFromHome(place({ chatId: "new" }))).toBe(true);
    expect(isAwayFromHome(place({ path: "/guide" }))).toBe(true);
    expect(isAwayFromHome(place({ path: "/skills/launch-email" }))).toBe(true);
  });

  it("is still there with a folder picked in the side panel, unless the folder is empty and shows its first steps", () => {
    expect(isAwayFromHome(place({ selectedId: "sales" }))).toBe(false);
    expect(isAwayFromHome(place({ selectedId: "legal" }))).toBe(true);
    // Files that aren't loaded yet can't say that a folder is empty.
    expect(isAwayFromHome(place({ selectedId: "legal", tree: { ...tree, loaded: false } }))).toBe(false);
    expect(isAwayFromHome(place({ selectedId: "legal", tree: null }))).toBe(false);
  });
});

describe("going to Home's own page", () => {
  const PLAN = "f0000000-0000-4000-8000-000000000001";
  const PLAN_PAGE = `/files/plan-${PLAN.replaceAll("-", "")}`;
  // The files of the person who is signed in, which `appAt` says.
  const files = () => filesStore(ACME);

  beforeEach(() => {
    vi.stubGlobal("localStorage", memoryStorage());
    vi.stubGlobal("sessionStorage", memoryStorage());
  });
  afterEach(() => {
    files().closeFile(PLAN);
    vi.unstubAllGlobals();
  });

  it("puts the cursor in the ask box and leaves the chat behind", async () => {
    const app = await appAt(`/w/acme?chat=${chatId(1)}`);
    expect(app.says(useHomePage).isAway()).toBe(true);
    expect(await app.does(app.says(useHomePage).go)).toBe("/?ask=true");
    expect(app.says(useHomePage).isAway()).toBe(false);
  });

  it("does so from a file too, whose page takes it out of view when it hears of the new address", async () => {
    const app = await appAt(`/w/acme${PLAN_PAGE}?chat=${chatId(1)}`);
    files().openFile(PLAN);
    expect(await app.does(app.says(useHomePage).go)).toBe("/?ask=true");
    // Any sooner, and that page would put the address right by itself, without the cursor (features/files/workbench.tsx).
    expect(files().getSnapshot().tabs.active).toBe(PLAN);
    expect(await app.back()).toBe(`${PLAN_PAGE}?chat=${chatId(1)}`);
  });

  it("takes a tab out of view that has no address of its own, and keeps it", async () => {
    const app = await appAt("/w/acme");
    files().openFile(PLAN);
    expect(app.says(useHomePage).isAway()).toBe(true);
    await app.does(app.says(useHomePage).go);
    expect(files().getSnapshot().tabs).toMatchObject({ tabs: [PLAN], active: null });
    expect(app.says(useHomePage).isAway()).toBe(false);
  });
});
