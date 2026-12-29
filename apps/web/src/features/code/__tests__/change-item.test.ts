import { describe, expect, it } from "vitest";
import { emptyTree } from "@/lib/tree/tree-state";
import { openingHref, ownOpening } from "@/shell/open-item";
import { changeItem, pullItem, type WorkOf } from "../change-item";
import { APP, APP_SLUG, CHAT } from "./code-app";

const branch = { mountId: APP, path: "/Development/acme-app", pullRequest: null };
const from: WorkOf = { chatId: CHAT };
const address = (item: ReturnType<typeof changeItem>, chat?: string) => openingHref("acme", ownOpening(item, { tree: emptyTree, chat }));

describe("a change, as something to open", () => {
  it("is its pull request while that is open, and whose work it is before and after", () => {
    expect(address(changeItem({ ...branch, pullRequest: { number: 214, state: "open" } }, from))).toBe(`/w/acme/repos/${APP_SLUG}/pulls/214`);
    const work = `/w/acme/repos/${APP_SLUG}/changes/68152bb38f474e2bb5e9a6b2f6a98882`;
    expect(address(changeItem(branch, from))).toBe(work);
    // Its page finds out whether somebody worked on since, or the merged change is the right one.
    for (const state of ["merged", "closed"] as const) expect(address(changeItem({ ...branch, pullRequest: { number: 214, state } }, from))).toBe(work);
    expect(address(changeItem(branch, { taskId: "ACME-142" }))).toBe(`/w/acme/repos/${APP_SLUG}/changes/ACME-142`);
  });

  it("opens at what one turn brought, or at a file, with the chat beside it", () => {
    const turn = { runId: "9f2c1d1a", turn: 3 };
    expect(address(changeItem({ ...branch, pullRequest: { number: 214, state: "open" } }, from, { turn }), CHAT)).toBe(`/w/acme/repos/${APP_SLUG}/pulls/214/turns?turn=9f2c1d1a%3A3&chat=${CHAT}`);
    expect(address(changeItem(branch, from, { turn }))).toMatch(/\/changes\/[0-9a-f]{32}\/turns\?turn=9f2c1d1a%3A3$/);
    expect(address(changeItem(branch, from, { tab: "files", path: "src/a b.ts" }))).toMatch(/\/files\?path=src%2Fa\+b\.ts$/);
  });

  it("is a pull request by its number where a place names it, whatever became of it", () => {
    expect(address(pullItem(branch, 213))).toBe(`/w/acme/repos/${APP_SLUG}/pulls/213`);
  });
});
