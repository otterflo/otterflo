import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import {
  displayName,
  displayNameAt,
  displayNameOfPath,
  fileRole,
  fileRoleAt,
  isPageName,
  isProjectFilePath,
  isTaskFilePath,
  isTasksFolderPath,
  pageStem,
  renamedName,
  renameParts,
  taskForNode,
} from "../display-name";

describe("what a file is", () => {
  it("finds task files as the API does: a .md directly in a tasks folder below a team folder", () => {
    expect(isTaskFilePath("/Marketing/tasks/MKT-12 Draft launch emails.md")).toBe(true);
    expect(isTaskFilePath("/Marketing/Spring launch/tasks/MKT-3 Plan.md")).toBe(true);
    expect(isTaskFilePath("/Marketing/Tasks/notes.MD")).toBe(true);
    // Not directly in tasks/, not Markdown, or a tasks folder at the top.
    expect(isTaskFilePath("/Marketing/tasks/old/MKT-1.md")).toBe(false);
    expect(isTaskFilePath("/Marketing/tasks/brief.txt")).toBe(false);
    expect(isTaskFilePath("/tasks/MKT-1.md")).toBe(false);
    expect(isTaskFilePath("/Marketing/tasks/.md")).toBe(false);
  });

  it("finds project.md in a folder inside a team folder, not in tasks/", () => {
    expect(isProjectFilePath("/Marketing/Spring launch/project.md")).toBe(true);
    expect(isProjectFilePath("/Marketing/Spring launch/Project.MD")).toBe(true);
    expect(isProjectFilePath("/Marketing/project.md")).toBe(false);
    expect(isProjectFilePath("/Marketing/tasks/project.md")).toBe(false);
  });

  it("names roles for icons", () => {
    expect(fileRoleAt("MKT-12 Draft.md", "/Marketing/tasks/MKT-12 Draft.md")).toBe("task");
    expect(fileRoleAt("project.md", "/Marketing/Spring launch/project.md")).toBe("project");
    expect(fileRoleAt("brief.md", "/Marketing/brief.md")).toBe("page");
    expect(fileRoleAt("leads.csv", "/Sales/leads.csv")).toBe("file");
    expect(fileRoleAt("brief.md", null)).toBe("page");
  });
});

describe("display names", () => {
  it("shows pages without .md, in any case, and keeps other extensions", () => {
    expect(pageStem("launch-plan.md")).toBe("launch-plan");
    expect(pageStem("Notes.MD")).toBe("Notes");
    expect(pageStem("leads.csv")).toBe("leads.csv");
    expect(pageStem("notes.markdown")).toBe("notes.markdown");
    expect(pageStem(".md")).toBe(".md");
    expect(isPageName("a.md")).toBe(true);
    expect(isPageName(".md")).toBe(false);
  });

  it("shows every file by its real name, .md included (the founder's call, 2026-11-25)", () => {
    expect(displayNameAt("MKT-12 Draft launch emails.md", "/Marketing/tasks/MKT-12 Draft launch emails.md")).toBe("MKT-12 Draft launch emails.md");
    expect(displayNameAt("project.md", "/Marketing/Spring launch/project.md")).toBe("project.md");
    expect(displayNameAt("Brand assets", "/Marketing/Brand assets", "folder")).toBe("Brand assets");
    expect(displayNameAt("logo.png", "/Marketing/logo.png")).toBe("logo.png");
    expect(displayNameOfPath("/Marketing/plan.md")).toBe("plan.md");
  });

  it("reads a node by its path", () => {
    const node = { id: "n1", name: "project.md", path: "/Marketing/Q1 renewals/project.md", kind: "file" as const };
    expect(displayName(node)).toBe("project.md");
  });
});

describe("renaming a file", () => {
  it("edits the whole name, extension included", () => {
    expect(renameParts("launch-plan.md")).toEqual({ value: "launch-plan.md", suffix: null });
    expect(renameParts("leads.csv")).toEqual({ value: "leads.csv", suffix: null });
    expect(renamedName("launch-plan.md", " spring plan.md ")).toBe("spring plan.md");
    expect(renamedName("launch-plan.md", "  ")).toBe("");
  });
});

describe("the task for a file", () => {
  const tasks = [
    { id: "MKT-12", nodeId: "a", path: "/Marketing/tasks/MKT-12 Draft.md" },
    { id: "MKT-13", nodeId: null, path: "/Marketing/tasks/MKT-13 Plan.md" },
  ];

  it("matches by node, else by path regardless of case", () => {
    expect(taskForNode(tasks, { id: "a", path: "/Marketing/tasks/renamed.md" })?.id).toBe("MKT-12");
    expect(taskForNode(tasks, { id: "b", path: "/marketing/TASKS/MKT-13 Plan.md" })?.id).toBe("MKT-13");
    expect(taskForNode(tasks, { id: "c", path: "/Marketing/tasks/MKT-12 Draft.md" })).toBeUndefined();
    expect(taskForNode(undefined, { id: "a", path: "/x" })).toBeUndefined();
  });
});

describe("Work's folders in Files", () => {
  const tree = loadTree(
    emptyTree,
    fullTree([
      node({ id: "g", name: "General", kind: "folder" }),
      node({ id: "t", name: "tasks", kind: "folder", parentId: "g", rootId: "g", path: "/General/tasks" }),
      node({ id: "p", name: "Test", kind: "folder", parentId: "g", rootId: "g", path: "/General/Test" }),
      node({ id: "pm", name: "project.md", parentId: "p", rootId: "g", path: "/General/Test/project.md" }),
      node({ id: "pt", name: "tasks", kind: "folder", parentId: "p", rootId: "g", path: "/General/Test/tasks" }),
      node({ id: "f", name: "Notes", kind: "folder", parentId: "g", rootId: "g", path: "/General/Notes" }),
      node({ id: "ps", name: "projects", kind: "folder", parentId: "g", rootId: "g", path: "/General/projects" }),
      node({ id: "deep", name: "projects", kind: "folder", parentId: "f", rootId: "g", path: "/General/Notes/projects" }),
    ]),
  );
  const at = (id: string) => tree.nodes.get(id)!;

  it("shows a tasks folder as Tasks, a team's or a project's, as Work does", () => {
    expect(isTasksFolderPath("/General/tasks")).toBe(true);
    expect(isTasksFolderPath("/General/Test/tasks")).toBe(true);
    expect(isTasksFolderPath("/tasks")).toBe(false);
    expect(fileRole(at("t"), tree)).toBe("tasks");
    expect(displayName(at("t"), tree)).toBe("Tasks");
    expect(displayName(at("pt"), tree)).toBe("Tasks");
  });

  it("marks a folder holding project.md as a project, and leaves other folders alone", () => {
    expect(fileRole(at("p"), tree)).toBe("projectFolder");
    expect(displayName(at("p"), tree)).toBe("Test");
    expect(fileRole(at("f"), tree)).toBe("folder");
    expect(fileRole(at("g"), tree)).toBe("folder");
  });

  it("shows a team's projects folder as Projects; a projects folder deeper down is an ordinary folder", () => {
    expect(fileRole(at("ps"), tree)).toBe("projects");
    expect(displayName(at("ps"), tree)).toBe("Projects");
    expect(fileRole(at("deep"), tree)).toBe("folder");
    expect(displayName(at("deep"), tree)).toBe("projects");
  });
});
