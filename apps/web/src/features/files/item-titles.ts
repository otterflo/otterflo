import { getNode, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { currentPath, displayName, findSkillFile, isMemoryFile, isProjectFilePath, isSkillNode } from "./display-name";
import { isMyFilesName } from "./my-files";

/*
 * What an item is called where things are listed by name: Home's suggestions, Jump back in and
 * Since you were here, search and ⌘K, the editor's tabs. A file that marks something is named for
 * what it marks, never by its file name: a skill's SKILL.md is the skill ("Pick up where I left off
 * in Launch email", never "in SKILL"), a project's project.md the project, a memory file its
 * place's memory. Plain functions, tested without a DOM.
 */

const FRONT_MATTER = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const unquote = (value: string) => value.replace(/^(["'])(.*)\1$/, "$2").trim();

/**
 * A key's value in the text's leading front matter: a top-level `key:`, else one inside a
 * `metadata:` block (the standard keeps a skill's own keys there). Null when there is none.
 */
export function frontMatterValue(text: string | null | undefined, key: string): string | null {
  const block = text ? FRONT_MATTER.exec(text)?.[1] : undefined;
  if (!block) return null;
  let parent: string | null = null;
  let nested: string | null = null;
  for (const line of block.split(/\r?\n/)) {
    const top = /^([\w-]+):[ \t]*(.*?)[ \t]*$/.exec(line);
    if (top) {
      parent = top[2] ? null : top[1]!;
      if (top[1] === key && top[2] && unquote(top[2])) return unquote(top[2]);
      continue;
    }
    const inner = /^[ \t]+([\w-]+):[ \t]*(.*?)[ \t]*$/.exec(line);
    if (inner && parent === "metadata" && inner[1] === key && inner[2]) nested ??= unquote(inner[2]) || null;
  }
  return nested;
}

/**
 * What a file that marks something is called, from its path (and its text, when read): a skill's
 * `SKILL.md` its skill (the front matter's `title`, else its folder's name: "Launch email"); a
 * project's `project.md` its project (the front matter's `name`, else its folder's); a design's
 * `design.json` the design; a memory file its place's memory ("Fernway memory", "Spring launch
 * memory", "Your memory" in Private); a folder's `AGENTS.md` its notes, as the Guide calls them
 * ("Sales notes"). Null for any other file. Names compare in any case, as storage's do.
 */
export function markerTitle(file: { name: string; path: string }, text?: string | null): string | null {
  const segments = file.path.split("/").filter(Boolean);
  if (segments.length < 2) return null;
  const folder = segments[segments.length - 2]!;
  switch (file.name.toLowerCase()) {
    case "skill.md":
      return frontMatterValue(text, "title") ?? folder;
    case "project.md":
      return isProjectFilePath(file.path) ? (frontMatterValue(text, "name") ?? folder) : null;
    case "design.json":
      return folder;
    case "memory.md":
      return segments.length === 2 && isMyFilesName(segments[0]!) ? "Your memory" : `${folder} memory`;
    case "agents.md":
      return `${folder} notes`;
    default:
      return null;
  }
}

/**
 * A node's title where items are listed by name: what it marks (`markerTitle`), else the name the
 * tree shows. With the tree, a `MEMORY.md` is memory only in a memory place and a `SKILL.md` a
 * skill's only in a skill's folder; anywhere else they are ordinary files.
 */
export function itemTitleOf(node: Pick<TreeNode, "id" | "kind" | "name" | "path" | "parentId">, state?: TreeState | null): string {
  if (node.kind === "file") {
    const lower = node.name.toLowerCase();
    const parent = state && node.parentId ? getNode(state, node.parentId) : undefined;
    const marks = lower === "memory.md" ? isMemoryFile(node, state) : lower === "skill.md" ? !state || isSkillNode(parent, state) : true;
    const title = marks ? markerTitle({ name: node.name, path: currentPath(node, state) }) : null;
    if (title) return title;
  }
  return displayName(node, state);
}

/** A skill's title as the tree can tell it: its SKILL.md's (its folder's name; a `title` key needs the file's text). */
export function skillTitleOf(skill: Pick<TreeNode, "id" | "kind" | "name" | "path">, state: TreeState): string {
  const page = findSkillFile(state, skill.id);
  return page ? itemTitleOf(page, state) : displayName(skill, state);
}
