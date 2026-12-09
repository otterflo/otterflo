import { describe, expect, it } from "vitest";
import { emptyTree, listFiles, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { searchItems } from "@/features/files/search-items";
import type { SearchResult } from "../api";
import { itemResults } from "../result-items";
import { resultTitle } from "../search-state";

/*
 * Search and ⌘K list a skill as the skill, by its title (a SKILL.md result opens its page:
 * contracts/skills.md, "Search"), and a memory file as its place's memory, never by their file
 * names.
 */

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "f", name: "Fernway", kind: "folder", path: "/Fernway" }),
    node({ id: "fm", name: "MEMORY.md", parentId: "f", rootId: "f", path: "/Fernway/MEMORY.md" }),
    node({ id: "skills", name: "Skills", kind: "folder", parentId: "f", rootId: "f", path: "/Fernway/Skills" }),
    node({ id: "s", name: "Launch email", kind: "folder", parentId: "skills", rootId: "f", path: "/Fernway/Skills/Launch email" }),
    node({ id: "sm", name: "SKILL.md", parentId: "s", rootId: "f", path: "/Fernway/Skills/Launch email/SKILL.md" }),
    node({ id: "st", name: "template.md", parentId: "s", rootId: "f", path: "/Fernway/Skills/Launch email/template.md" }),
  ]),
);

const file = (nodeId: string, title: string, path: string): SearchResult =>
  ({ kind: "file", title, path, nodeId, taskId: null, chatId: null, messageId: null, commentId: null }) as SearchResult;

describe("search results", () => {
  it("show a skill once for its files, by its title, and a memory file as its place's memory", () => {
    const results = itemResults(
      [
        file("sm", "SKILL.md", "/Fernway/Skills/Launch email/SKILL.md"),
        file("st", "template.md", "/Fernway/Skills/Launch email/template.md"),
        file("fm", "MEMORY.md", "/Fernway/MEMORY.md"),
      ],
      tree,
      "launch",
    );
    expect(results.map((result) => [result.nodeId, result.item, resultTitle(result), result.path])).toEqual([
      ["s", "skill", "Launch email", "/Fernway/Skills/Launch email"],
      ["fm", "memory", "Fernway memory", "/Fernway/MEMORY.md"],
    ]);
  });

  it("keep a skill's other file found by its exact name, but a SKILL.md is always its skill", () => {
    expect(itemResults([file("st", "template.md", "/x")], tree, "template.md").map((result) => [result.nodeId, result.item])).toEqual([["st", undefined]]);
    expect(itemResults([file("sm", "SKILL.md", "/x")], tree, "skill.md").map((result) => [result.nodeId, result.item, result.title])).toEqual([["s", "skill", "Launch email"]]);
  });
});

describe("⌘K's files", () => {
  const entries = (ids: string[]) => ids.map((id) => listFiles(tree).find((entry) => entry.node.id === id)!);

  it("list a skill once, as the skill, and a memory file as its place's memory", () => {
    expect(searchItems(entries(["sm", "st", "fm"]), tree, "launch").map((item) => [item.node.id, item.kind, item.name])).toEqual([
      ["s", "skill", "Launch email"],
      ["fm", "memory", "Fernway memory"],
    ]);
  });

  it("find a skill's other file by its exact name", () => {
    expect(searchItems(entries(["st"]), tree, "template.md").map((item) => [item.node.id, item.kind])).toEqual([["st", "file"]]);
  });
});
