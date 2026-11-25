import { describe, expect, it } from "vitest";
import {
  displayName,
  displayNameAt,
  displayNameOfPath,
  fileRoleAt,
  isPageName,
  isProjectFilePath,
  isTaskFilePath,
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

  it("shows tasks by their file name and project.md as its project", () => {
    expect(displayNameAt("MKT-12 Draft launch emails.md", "/Marketing/tasks/MKT-12 Draft launch emails.md")).toBe("MKT-12 Draft launch emails");
    expect(displayNameAt("project.md", "/Marketing/Spring launch/project.md")).toBe("Spring launch");
    expect(displayNameAt("project.md", "/Marketing/project.md")).toBe("project");
    expect(displayNameAt("Brand assets", "/Marketing/Brand assets", "folder")).toBe("Brand assets");
    expect(displayNameAt("logo.png", "/Marketing/logo.png")).toBe("logo.png");
    expect(displayNameOfPath("/Marketing/Spring launch/project.md")).toBe("Spring launch");
    expect(displayNameOfPath("/Marketing/plan.md")).toBe("plan");
  });

  it("reads a node by its path", () => {
    const node = { id: "n1", name: "project.md", path: "/Marketing/Q1 renewals/project.md", kind: "file" as const };
    expect(displayName(node)).toBe("Q1 renewals");
    expect(displayName({ ...node, kind: "folder" })).toBe("project.md");
  });
});

describe("renaming a page", () => {
  it("edits the stem with .md after it, and keeps .md on commit", () => {
    expect(renameParts("launch-plan.md")).toEqual({ value: "launch-plan", suffix: ".md" });
    expect(renameParts("leads.csv")).toEqual({ value: "leads.csv", suffix: null });
    expect(renamedName("launch-plan.md", "spring plan")).toBe("spring plan.md");
    expect(renamedName("Notes.MD", "Meeting notes")).toBe("Meeting notes.MD");
    // Typing the extension doesn't double it; an empty stem is no name.
    expect(renamedName("launch-plan.md", "spring plan.md")).toBe("spring plan.md");
    expect(renamedName("launch-plan.md", "  ")).toBe("");
    expect(renamedName("launch-plan.md", ".md")).toBe("");
    expect(renamedName("leads.csv", " leads-2025.csv ")).toBe("leads-2025.csv");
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
