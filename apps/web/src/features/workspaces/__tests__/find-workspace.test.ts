import { afterEach, describe, expect, it, vi } from "vitest";
import { pageAt } from "@/features/auth/__tests__/page-at";
import { queryKeys } from "@/lib/api/queries";
import { matchingWorkspaces } from "../find-workspace";
import { WorkspacePicker } from "../picker-page";

const WORKSPACES = [
  { name: "Riverbed Studio", slug: "riverbed" },
  { name: "Acme", slug: "acme" },
  { name: "The Acme Field Team", slug: "field" },
  { name: "Studio West", slug: "west" },
  { name: "Harbor", slug: "old-studio" },
];
const names = (typed: string) => matchingWorkspaces(WORKSPACES, typed).map((workspace) => workspace.name);

describe("finding a workspace", () => {
  it("shows them all, in their order, while nothing is typed", () => {
    expect(names("")).toEqual(WORKSPACES.map((workspace) => workspace.name));
    expect(names("   ")).toHaveLength(WORKSPACES.length);
  });

  it("finds by name or address, whatever the case, those that start with it first", () => {
    expect(names("studio")).toEqual(["Studio West", "Riverbed Studio", "Harbor"]);
    expect(names(" ACME ")).toEqual(["Acme", "The Acme Field Team"]);
    expect(names("zebra")).toEqual([]);
  });

  it("leaves the list it was given as it is", () => {
    const before = [...WORKSPACES];
    matchingWorkspaces(WORKSPACES, "studio");
    expect(WORKSPACES).toEqual(before);
  });
});

describe("the page to choose one", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows a name that has no room whole under the pointer, and cuts it at the end of its own direction", async () => {
    const workspaces = [
      { id: "w1", name: "The Harbor and Hollow Restoration and Shipbuilding Company", slug: "harbor-and-hollow", role: "owner" },
      { id: "w2", name: "شركة الميناء", slug: "harbor", role: "member" },
    ];
    const { html } = await pageAt("/workspaces", WorkspacePicker, [[queryKeys.me, { user: { id: "u1", name: "Sam Taylor", email: "sam@acme.example", image: null }, workspaces }]]);
    for (const { name } of workspaces) expect(html).toMatch(new RegExp(`text-left"><span data-cut="" dir="auto" class="truncate[^"]*">${name}</span>`));
  });
});
