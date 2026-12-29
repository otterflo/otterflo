import { createElement } from "react";
import { Dialog } from "@otterflo/ui/components/dialog";
import { describe, expect, it, vi } from "vitest";
import { drawAt, repo } from "@/features/code/__tests__/code-app";
import type { Team } from "@/lib/api/types";
import type { StorageNode } from "@/lib/storage/types";
import { emptyTree, loadTree, type TreeNode } from "@/lib/tree/tree-state";
import type { GithubRepository, RepoMount } from "../types";

/* Which folder a repository goes in when it is added to Files. */

const node = (id: string, rootId: string, parentId: string | null, name: string, path: string) =>
  ({ id, parentId, rootId, kind: "folder", name, path, updatedAt: "2026-12-20T10:00:00Z", updatedBy: null }) as unknown as StorageNode;
const tree = loadTree(emptyTree, {
  full: true,
  cursor: "1",
  removed: [],
  nodes: [
    node("root-private", "root-private", null, "Private", "/Private"),
    node("root-dev", "root-dev", null, "Development", "/Development"),
    node("app", "root-dev", "root-dev", "acme-app", "/Development/acme-app"),
    node("notes", "root-dev", "root-dev", "Notes", "/Development/Notes"),
    node("tasks", "root-dev", "root-dev", "Tasks", "/Development/Tasks"),
    node("root-sales", "root-sales", null, "Sales", "/Sales"),
  ],
});
vi.mock("@/lib/storage/workspace-storage", async (original) => ({ ...(await original<typeof import("@/lib/storage/workspace-storage")>()), useTreeState: () => tree }));
const team = (id: string, name: string, over: Partial<Team> = {}) => ({ id, name, rootId: `root-${id}`, color: "indigo", icon: null, isGeneral: false, isMember: false, memberCount: 5, ...over }) as unknown as Team;
const TEAMS = [team("dev", "Development", { isMember: true }), team("sales", "Sales", { memberCount: 1 })];
vi.mock("@/features/files/use-teams", async (original) => ({
  ...(await original<typeof import("@/features/files/use-teams")>()),
  useTeamsByRoot: () => ({ byRoot: new Map(TEAMS.map((each) => [each.rootId, each])), order: TEAMS.map((each) => each.rootId) }),
}));

const { AddToFilesForm, suggestedRoot } = await import("../add-to-files-dialog");

const REPOSITORY = { repo: "acme/mobile-app", defaultBranch: "main" } as unknown as GithubRepository;
const ADDED: RepoMount[] = [repo("m-1", "acme-app", { teamId: "dev", path: "/Development/acme-app" })];

async function show(mounts: RepoMount[] = ADDED) {
  // Its title belongs to a window, so it is drawn inside one.
  const dom = await drawAt("/code", () => createElement(Dialog, { open: true }, createElement(AddToFilesForm, { repository: REPOSITORY, mounts, onAdded: () => undefined })), { repos: mounts });
  const rows = dom.querySelectorAll("[role=treeitem]");
  return {
    text: dom.textContent,
    names: rows.map((row) => row.textContent),
    row: (name: string) => rows.find((row) => row.textContent.startsWith(name)),
    tabbed: rows.filter((row) => row.getAttribute("tabindex") === "0").map((row) => row.textContent),
    facts: dom.querySelectorAll("dd").map((fact) => fact.textContent),
  };
}

describe("the folder a repository goes in", () => {
  it("is one of the teams' folders, never somebody's own", async () => {
    const window = await show();
    expect(window.text).toContain("Add acme/mobile-app to Files");
    expect(window.names.filter((name) => name === "Private")).toEqual([]);
    expect(window.names).toEqual(expect.arrayContaining(["Development", "Sales"]));
  });

  it("starts as a new folder in the team that has repositories already, or else in your own", async () => {
    const roots = ["root-sales", "root-dev"].map((id) => tree.nodes.get(id)) as TreeNode[];
    const teams = new Map(TEAMS.map((each) => [each.rootId, each]));
    expect(suggestedRoot(roots, teams, [repo("m-2", "crm", { teamId: "sales" })])?.name).toBe("Sales");
    expect(suggestedRoot(roots, teams, [])?.name).toBe("Development");
    const window = await show();
    expect(window.row("mobile-app")?.getAttribute("aria-selected")).toBe("true");
    expect(window.facts).toEqual(["Development / mobile-app", "5 people and their agents", "main"]);
  });

  it("isn't inside another repository, nor the team's tasks", async () => {
    const window = await show();
    expect(window.row("acme-app")?.textContent).toBe("acme-appAlready a repo");
    for (const name of ["acme-app", "Tasks"]) {
      expect(window.row(name)?.getAttribute("aria-disabled")).toBe("true");
      expect(window.row(name)?.getAttribute("tabindex")).toBeNull();
    }
    expect(window.row("Notes")?.getAttribute("aria-disabled")).toBeNull();
  });

  it("is one stop of the Tab key, at the folder that is picked", async () => {
    expect((await show()).tabbed).toEqual(["Development"]);
  });
});
