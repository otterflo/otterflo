import { describe, expect, it } from "vitest";
import { drawTree, rowsOf } from "./tree-fixture";

/*
 * Which icon each row of the side panel's file tree has, in the tree itself: the From chats row
 * and the Plugins row name theirs there.
 */

const names = (scope: "teams" | "private") =>
  rowsOf(drawTree(scope)).map(({ name, icon }) => {
    const drawn = /^<svg [^>]*data-slot="color-icon" data-name="([^"]+)"/.exec(icon)?.[1];
    return drawn ? `${name}: ${drawn}` : name;
  });

describe("the file tree's icons", () => {
  it("has a colorful one in every row but a picked one and a task with a status", () => {
    expect(names("teams")).toEqual([
      "General: pebbles",
      "MEMORY.md: memory",
      "Welcome.md: doc",
      "Plugins: plugins",
      "Marketing: marketing",
      "Spring launch: project",
      "Tasks: tasks",
      "MKT-1.md",
      "MKT-2.md: tasks",
      "project.md: project",
      "Tasks: tasks",
      "Campaigns: folder",
      "Q1 budget.xlsx: sheets",
      "Homepage: designs",
      "Write a post: skill",
      "Brief.docx: doc",
      "Launch photo.png: image",
      "Picked.pdf",
      "Plugins: plugins",
      "Engineering: rocket",
      "Orders: database",
      "web: repo",
      "setup.sh: code",
      "Plugins: plugins",
      "Studio",
      "Plugins: plugins",
    ]);
    expect(names("private")).toEqual(["From chats: fromchats", "Trips: folder", "Notes.md: doc"]);
  });

  it("shows the icon someone picked, and how far a task is", () => {
    const icons = Object.fromEntries(rowsOf(drawTree("teams")).map(({ name, icon }) => [name, icon]));
    expect(icons["Picked.pdf"]).toContain('data-slot="first-light-team-icon" data-name="star"');
    expect(icons.Studio).toContain('data-slot="first-light-team-icon" data-name="leaf"');
    expect(icons["MKT-1.md"]).toContain('data-status="in_progress"');
  });
});
