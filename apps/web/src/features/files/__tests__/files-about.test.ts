import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { codeTabId } from "@/features/github/format";
import type { RepoMount } from "@/features/github/types";
import { tableTabId } from "@/features/sources/table-tab";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { aboutTab, folderOfTab, tabTitle, type TabFacts } from "../files-about";
import { GUIDE_TAB_ID, teamspaceTabId } from "../page-tabs";

/*
 * What a message beside an open tab is about, by the id its own kind has, and the folder a new chat
 * beside it works in.
 */

/** A private root's id is a version-8 UUID. */
const PRIVATE = "4f0e2c1a-7b3d-8c5e-8f6a-9b0c1d2e3f4a";

const inMarketing = (id: string, parentId: string, path: string) => node({ id, name: path.split("/").pop()!, parentId, rootId: "m", path });

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "m", name: "Marketing", kind: "folder" }),
    inMarketing("brief", "m", "/Marketing/brief.md"),
    inMarketing("notes", "m", "/Marketing/Notes"),
    inMarketing("projects", "m", "/Marketing/projects"),
    inMarketing("launch", "projects", "/Marketing/projects/Spring launch"),
    inMarketing("launch-md", "launch", "/Marketing/projects/Spring launch/project.md"),
    inMarketing("launch-tasks", "launch", "/Marketing/projects/Spring launch/tasks"),
    inMarketing("mkt-12", "launch-tasks", "/Marketing/projects/Spring launch/tasks/MKT-12.md"),
    inMarketing("invite", "launch", "/Marketing/projects/Spring launch/Invite screen"),
    inMarketing("invite-json", "invite", "/Marketing/projects/Spring launch/Invite screen/design.json"),
    inMarketing("invite-artboards", "invite", "/Marketing/projects/Spring launch/Invite screen/artboards"),
    ...["Invite your team", "On its way", "On a phone", "It bounced"].map((name) => inMarketing(`invite ${name}`, "invite-artboards", `/Marketing/projects/Spring launch/Invite screen/artboards/${name}.html`)),
    inMarketing("site", "m", "/Marketing/site"),
    inMarketing("skill", "m", "/Marketing/Launch email"),
    inMarketing("skill-md", "skill", "/Marketing/Launch email/SKILL.md"),
    node({ id: PRIVATE, name: "Private", kind: "folder", rootId: PRIVATE }),
    node({ id: "sketch", name: "Sketch", parentId: PRIVATE, rootId: PRIVATE, path: "/Private/Sketch" }),
    node({ id: "sketch-json", name: "design.json", parentId: "sketch", rootId: PRIVATE, path: "/Private/Sketch/design.json" }),
  ]),
);

const MOUNT = "437838f4-bc48-4414-91d5-244329a3f673";
const SOURCE = "05c70a7c-85d5-4832-ba08-85c11d97fcb0";
const TEAM = "4f0e2c1a-7b3d-4c5e-8f6a-9b0c1d2e3f4a";

const REPO: RepoMount = { id: MOUNT, teamId: TEAM, path: "/Marketing/site", name: "site", repo: "acme/site", defaultBranch: "main" };

const facts: TabFacts = {
  tree,
  mounts: [REPO],
  teams: [{ id: TEAM, name: "Marketing", rootId: "m" }],
  taskId: (id) => (id === "mkt-12" ? "MKT-12" : undefined),
  projectId: (id) => (id === "launch" ? "p-1" : undefined),
  canWrite: () => true,
};
const about = (tab: string | null, change: Partial<TabFacts> = {}) => aboutTab(tab, { ...facts, ...change });
const icon = (tab: string) => (about(tab)?.icon as ReactElement<Record<string, unknown>>).props;

describe("what an open tab is about", () => {
  it("is the file, the design or the skill in it", () => {
    expect(about("brief")).toEqual({ kind: "node", id: "brief", label: tabTitle("brief", facts) });
    expect(about("invite")).toMatchObject({ kind: "node", id: "invite", label: "Invite screen" });
    expect(about("skill")).toMatchObject({ kind: "node", id: "skill" });
  });

  it("says what to ask for in a design: a change to all of it, or none for someone who can only read it", () => {
    expect(about("invite")?.placeholder).toBe("Ask for a change to all four");
    expect(about("invite", { canWrite: (node) => node.id !== "invite" })?.placeholder).toBe("Ask about this design");
    // Agents only read in Private.
    expect(about("sketch")).toMatchObject({ id: "sketch", placeholder: "Ask about this design" });
  });

  it("is the task a task's file is and the project a project.md is, by their own ids", () => {
    expect(about("mkt-12")).toMatchObject({ kind: "task", id: "MKT-12" });
    expect(about("launch-md")).toMatchObject({ kind: "project", id: "p-1" });
    // Until those have loaded it is the file.
    expect(about("mkt-12", { taskId: () => undefined })).toMatchObject({ kind: "node", id: "mkt-12" });
    expect(about("launch-md", { projectId: () => undefined })).toMatchObject({ kind: "node", id: "launch-md" });
  });

  it("is a table or a team's folder by the ids a message takes", () => {
    expect(about(tableTabId(SOURCE, "public.orders"))).toEqual({ kind: "table", id: `${SOURCE}/public.orders`, label: "orders" });
    expect(about(teamspaceTabId(TEAM))).toEqual({ kind: "node", id: "m", label: "Marketing", placeholder: "What should Marketing get done?" });
  });

  it("has the icon somebody picked for a task or a project, which the message box can't know", () => {
    expect(icon("mkt-12")).toMatchObject({ nodeId: "mkt-12" });
    // A project's icon is its folder's, on its page and on its project.md alike.
    expect(icon("launch-md")).toMatchObject({ project: { nodeId: "launch" } });
    // The box draws every other thing's by its kind and id.
    expect(about("invite")).not.toHaveProperty("icon");
  });

  it("is asked about where it is a task, on the task's page and on its file", () => {
    expect(about("mkt-12")?.placeholder).toBe("Ask about this task");
    expect(about("brief")?.placeholder).toBeUndefined();
  });

  it("is the repository on its folder and on every file of it", () => {
    const repo = { kind: "repo", id: MOUNT, label: "site", placeholder: "What should change?" };
    expect(about("site")).toEqual(repo);
    expect(about(codeTabId(MOUNT, "main", "src/limit.ts"))).toEqual(repo);
    // Until the repositories have loaded, or once it was taken out of Files, there is nothing to name.
    expect(about("site", { mounts: [] })).toBeNull();
    expect(about(codeTabId(MOUNT, "main", "src/limit.ts"), { mounts: [] })).toBeNull();
  });

  it("is nothing for a folder, the Guide, or no tab", () => {
    for (const tab of ["notes", GUIDE_TAB_ID, "gone", null]) {
      expect(about(tab), String(tab)).toBeNull();
    }
  });
});

describe("the folder a new chat beside it works in", () => {
  it("is the project the thing lies in, else its team's", () => {
    expect(folderOfTab("brief", facts)).toBe("m");
    expect(folderOfTab("mkt-12", facts)).toBe("launch");
    expect(folderOfTab("launch-md", facts)).toBe("launch");
    expect(folderOfTab(teamspaceTabId(TEAM), facts)).toBe("m");
    expect(folderOfTab("site", facts)).toBe("m");
    expect(folderOfTab(codeTabId(MOUNT, "main", "src/limit.ts"), facts)).toBe("m");
    for (const tab of [GUIDE_TAB_ID, "gone", null]) expect(folderOfTab(tab, facts), String(tab)).toBeNull();
  });
});
