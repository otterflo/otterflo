import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { fileRole, isMemoryFile, isOneItemFolder, isSkillNode } from "../display-name";
import { explorerRows } from "../explorer-rows";

/*
 * Skills and memory files in Files (contracts/skills.md, "In Files"; contracts/memory.md, "Scopes"):
 * a folder holding SKILL.md is one item with the open book; MEMORY.md is a memory file at the top of
 * a team folder, at the top of Private, or beside a project's project.md, and an ordinary file
 * anywhere else.
 */

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "f", name: "Fernway", kind: "folder" }),
    node({ id: "fm", name: "MEMORY.md", parentId: "f", rootId: "f", path: "/Fernway/MEMORY.md" }),
    node({ id: "sk", name: "Skills", kind: "folder", parentId: "f", rootId: "f", path: "/Fernway/Skills" }),
    node({ id: "le", name: "Launch email", kind: "folder", parentId: "sk", rootId: "f", path: "/Fernway/Skills/Launch email" }),
    node({ id: "le-md", name: "skill.MD", parentId: "le", rootId: "f", path: "/Fernway/Skills/Launch email/skill.MD" }),
    node({ id: "le-t", name: "template.md", parentId: "le", rootId: "f", path: "/Fernway/Skills/Launch email/template.md" }),
    node({ id: "pr", name: "Projects", kind: "folder", parentId: "f", rootId: "f", path: "/Fernway/Projects" }),
    node({ id: "sl", name: "Spring launch", kind: "folder", parentId: "pr", rootId: "f", path: "/Fernway/Projects/Spring launch" }),
    node({ id: "sl-p", name: "project.md", parentId: "sl", rootId: "f", path: "/Fernway/Projects/Spring launch/project.md" }),
    node({ id: "sl-m", name: "memory.md", parentId: "sl", rootId: "f", path: "/Fernway/Projects/Spring launch/memory.md" }),
    node({ id: "notes", name: "Notes", kind: "folder", parentId: "f", rootId: "f", path: "/Fernway/Notes" }),
    node({ id: "notes-m", name: "MEMORY.md", parentId: "notes", rootId: "f", path: "/Fernway/Notes/MEMORY.md" }),
    node({ id: "sj", name: "SKILL.md", kind: "folder", parentId: "notes", rootId: "f", path: "/Fernway/Notes/SKILL.md" }),
  ]),
);

describe("skills in the tree", () => {
  it("knows a skill by its SKILL.md, in any case, and only with the tree", () => {
    expect(isSkillNode(tree.nodes.get("le"), tree)).toBe(true);
    expect(isSkillNode(tree.nodes.get("le"))).toBe(false);
    // A folder named SKILL.md doesn't mark its folder.
    expect(isSkillNode(tree.nodes.get("notes"), tree)).toBe(false);
    expect(isSkillNode(tree.nodes.get("sk"), tree)).toBe(false);
    expect(isOneItemFolder(tree.nodes.get("le"), tree)).toBe(true);
    expect(fileRole(tree.nodes.get("le")!, tree)).toBe("skill");
  });

  it("shows a skill as one row: its files stay out of the tree", () => {
    const rows = explorerRows(tree, [tree.nodes.get("f")!], new Set(["f", "sk", "le"]), null);
    const ids = rows.flatMap((row) => (row.type === "node" ? [row.node.id] : []));
    expect(ids).toContain("le");
    expect(ids).not.toContain("le-md");
    expect(ids).not.toContain("le-t");
  });
});

describe("memory files in the tree", () => {
  it("marks MEMORY.md at a team folder's top and beside project.md, and nowhere else", () => {
    expect(isMemoryFile(tree.nodes.get("fm")!, tree)).toBe(true);
    expect(isMemoryFile(tree.nodes.get("sl-m")!, tree)).toBe(true);
    expect(isMemoryFile(tree.nodes.get("notes-m")!, tree)).toBe(false);
    expect(fileRole(tree.nodes.get("fm")!, tree)).toBe("memory");
    expect(fileRole(tree.nodes.get("notes-m")!, tree)).toBe("page");
  });
});
