import { describe, expect, it } from "vitest";
import { createSharesApi, itemSetKey, peopleLosingShare, sharedByText, sharedPeopleByNode, sharedWithText } from "../shares";

const person = (name: string) => ({ shareId: name, userId: name, name, image: null, level: "view" as const, sharedAt: "2026-12-08T10:00:00.000Z" });

describe("sharing a private item with people (contracts/person-shares.md)", () => {
  it("calls the share routes", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const api = createSharesApi(async <T>(method: string, path: string, body?: unknown) => {
      calls.push(body === undefined ? { method, path } : { method, path, body });
      return { items: [] } as T;
    });
    expect(await api.mine("ws-1")).toEqual([]);
    await api.put("ws-1", { nodeId: "n1", userId: "u1", level: "edit" });
    await api.remove("ws-1", "share 1");
    await api.stop("ws-1", "n1");
    expect(await api.withMe("ws-1")).toEqual([]);
    expect(calls).toEqual([
      { method: "GET", path: "/v1/workspaces/ws-1/shares" },
      { method: "PUT", path: "/v1/workspaces/ws-1/shares", body: { nodeId: "n1", userId: "u1", level: "edit" } },
      { method: "DELETE", path: "/v1/workspaces/ws-1/shares/share%201" },
      { method: "DELETE", path: "/v1/workspaces/ws-1/shares?nodeId=n1" },
      { method: "GET", path: "/v1/workspaces/ws-1/shared-with-me" },
    ]);
  });

  it("says who it is shared with, and by whom", () => {
    expect(sharedWithText([])).toBe("");
    expect(sharedWithText([person("Sam Taylor")])).toBe("Shared with Sam Taylor");
    expect(sharedWithText([person("Sam Taylor"), person("Dana Brooks")])).toBe("Shared with Sam Taylor and Dana Brooks");
    expect(sharedWithText([person("Sam Taylor"), person("Dana Brooks"), person("Jordan Carter")])).toBe("Shared with Sam Taylor and 2 others");
    expect(sharedByText({ sharedBy: { userId: "u", name: "Sam Taylor", image: null }, level: "edit" })).toBe("Shared by Sam Taylor · can edit");
    expect(sharedByText({ sharedBy: { userId: "u", name: "Sam Taylor", image: null }, level: "view" })).toBe("Shared by Sam Taylor · can view");
  });

  it("tells when the set of shared items changed, whatever the order", () => {
    const a = { nodeId: "a", level: "view" as const, as: "A.md" };
    const b = { nodeId: "b", level: "edit" as const, as: "B.md" };
    expect(itemSetKey([a, b])).toBe(itemSetKey([b, a]));
    expect(itemSetKey([a])).not.toBe(itemSetKey([a, b]));
    expect(itemSetKey([a])).not.toBe(itemSetKey([{ ...a, level: "edit" }]));
    expect(sharedPeopleByNode([{ nodeId: "n1", people: [person("Sam Taylor")] }]).get("n1")).toHaveLength(1);
  });
});

describe("peopleLosingShare", () => {
  const items = [
    { nodeId: "doc", people: [person("sam"), person("dana")] },
    { nodeId: "inside", people: [person("sam")] },
    { nodeId: "elsewhere", people: [person("jordan")] },
  ] as unknown as Parameters<typeof peopleLosingShare>[0];

  it("counts each person once, for the item and what's inside it", () => {
    const inside = new Set(["doc", "inside"]);
    expect(peopleLosingShare(items, (id) => inside.has(id)).map((p) => p.userId)).toEqual(["sam", "dana"]);
    expect(peopleLosingShare(items, () => false)).toEqual([]);
  });
});
