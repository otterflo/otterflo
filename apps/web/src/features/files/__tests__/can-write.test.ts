import { describe, expect, it } from "vitest";
import { canWriteWith } from "../use-teams";

// A team folder's root, and someone's private root (UUIDv8, as my-files.ts reads them).
const TEAM = "11111111-1111-4111-8111-111111111111";
const PRIVATE = "22222222-2222-8222-8222-222222222222";
const ALL = { "*": ["list", "read", "write"] };
const parents: Record<string, string | null> = { inside: "folder", folder: null, beside: null };
const parentOf = (id: string) => parents[id] ?? null;

describe("canWriteWith", () => {
  it("follows a root's grant, `*` for team folders, and everything with no token yet", () => {
    expect(canWriteWith(null, TEAM)).toBe(true);
    expect(canWriteWith({ roots: ALL, items: [] }, TEAM)).toBe(true);
    expect(canWriteWith({ roots: { [TEAM]: ["list", "read"] }, items: [] }, TEAM)).toBe(false);
  });

  it("never lets an admin's `*` edit an item of someone's Private shared with them to view", () => {
    const view = [{ node: "doc", root: PRIVATE, actions: ["list", "read"] }];
    expect(canWriteWith({ roots: ALL, items: view }, PRIVATE, "doc", parentOf)).toBe(false);
    expect(canWriteWith({ roots: ALL, items: [] }, PRIVATE)).toBe(false);
  });

  it("lets an item shared to edit, and what's inside it, be changed, and nothing beside it", () => {
    const edit = [{ node: "folder", root: PRIVATE, actions: ["list", "read", "write"] }];
    expect(canWriteWith({ roots: {}, items: edit }, PRIVATE, "folder", parentOf)).toBe(true);
    expect(canWriteWith({ roots: {}, items: edit }, PRIVATE, "inside", parentOf)).toBe(true);
    expect(canWriteWith({ roots: {}, items: edit }, PRIVATE, "beside", parentOf)).toBe(false);
  });

  it("lets the person's own Private (named in roots) be changed", () => {
    expect(canWriteWith({ roots: { [PRIVATE]: ["list", "read", "write"] }, items: [] }, PRIVATE, "doc", parentOf)).toBe(true);
  });
});
