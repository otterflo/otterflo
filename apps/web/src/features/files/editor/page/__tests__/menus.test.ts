import { describe, expect, it } from "vitest";
import type { FileEntry, TreeNode } from "@/lib/tree/tree-state";
import { MentionMenu } from "../mention-menu";
import type { TaskSummary } from "@/features/tasks/types";
import { SlashMenu } from "../slash-menu";

const file = (id: string, name: string): TreeNode => ({ id, name, kind: "file", parentId: "m", rootId: "m" }) as unknown as TreeNode;

describe("the / menu (W65)", () => {
  const menu = new SlashMenu({
    filePath: () => "/Marketing/launch-plan.md",
    images: () => [
      { node: file("a", "launch-banner.png"), path: "/Marketing/launch-banner.png" },
      { node: file("b", "chart.png"), path: "/Marketing/chart.png" },
    ],
  });

  it("filters blocks, and says so when nothing matches", () => {
    expect(menu.items("quo").map((item) => (item.kind === "block" ? item.block.id : item.kind))).toEqual(["quote"]);
    expect(menu.items("zzz")).toEqual([{ kind: "empty", label: "No blocks match “zzz”" }]);
  });

  it("lists the folder's images once Image is picked", () => {
    menu.imagesMode = true;
    expect(menu.items("").map((item) => (item.kind === "image" ? item.node.name : item.kind))).toEqual(["launch-banner.png", "chart.png"]);
    expect(menu.items("char").map((item) => (item.kind === "image" ? item.node.name : item.kind))[0]).toBe("chart.png");
    expect(menu.items("zzz")).toEqual([{ kind: "empty", label: "No images match “zzz”" }]);
    menu.hide();
    expect(menu.imagesMode).toBe(false);
  });
});

const task = (id: string | null, title: string, status: TaskSummary["status"], updatedAt: string, path = `/Marketing/Tasks/${id} ${title}.md`) =>
  ({ id, title, status, updatedAt, path }) as TaskSummary;

describe("@ in a page (W65)", () => {
  const entries: FileEntry[] = [
    { node: file("self", "launch-plan.md"), path: "/Marketing/launch-plan.md" },
    { node: file("p1", "pricing-page.md"), path: "/Marketing/launch/pricing-page.md" },
    { node: file("p2", "pricing-faq.md"), path: "/Marketing/pricing-faq.md" },
    { node: file("l", "leads.csv"), path: "/Sales/leads.csv" },
  ];
  const create = () =>
    new MentionMenu({
      files: () => entries,
      filePath: () => "/Marketing/launch-plan.md",
      self: () => "self",
      displayName: (node) => node.name.replace(/\.md$/, ""),
    });
  const ids = (menu: MentionMenu, query: string) => menu.items(query).map((entry) => (entry.kind === "task" ? entry.task.id : entry.file.node.id));

  it("finds files by their shown name, leaving the page itself out", () => {
    const menu = create();
    expect(ids(menu, "pric")).toEqual(["p2", "p1"]);
    expect(ids(menu, "")).toEqual(["p1", "p2", "l"]);
    expect(ids(menu, "sales")).toEqual(["l"]);
  });

  it("lists tasks above files, by title or ID, and the open ones before anything is typed", () => {
    const menu = create();
    menu.setTasks([
      task("MKT-1", "Collect pricing examples", "done", "2026-12-20T00:00:00Z"),
      task("MKT-4", "Write the pricing page", "in_progress", "2026-12-18T00:00:00Z"),
      task("MKT-7", "Plan the launch", "todo", "2026-12-19T00:00:00Z"),
      // A file that isn't a task yet has no ID to name it by.
      task(null, "Pricing notes", null, "2026-12-21T00:00:00Z"),
    ]);
    expect(ids(menu, "").slice(0, 2)).toEqual(["MKT-7", "MKT-4"]);
    expect(ids(menu, "pricing")).toHaveLength(4);
    expect(ids(menu, "pricing").slice(0, 2).sort()).toEqual(["MKT-1", "MKT-4"]);
    expect(ids(menu, "pricing").slice(2)).toEqual(["p2", "p1"]);
    expect(ids(menu, "mkt-7")).toEqual(["MKT-7"]);
  });

  it("lists a task once, not its file too, and never the task being written", () => {
    const menu = create();
    menu.setTasks([
      task("MKT-8", "Pricing page", "todo", "2026-12-20T00:00:00Z", "/Marketing/launch/pricing-page.md"),
      task("MKT-9", "Launch plan and pricing", "todo", "2026-12-21T00:00:00Z", "/Marketing/launch-plan.md"),
    ]);
    expect(ids(menu, "pric")).toEqual(["MKT-8", "p2"]);
    expect(ids(menu, "")).toEqual(["MKT-8", "p2", "l"]);
  });
});
