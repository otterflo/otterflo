import { Suspense, type ComponentProps } from "react";
import { lazyPart } from "@/lib/lazy-part";
import { getNode, pathOf, type TreeState } from "@/lib/tree/tree-state";
import { fileRole, isSkillNode } from "@/features/files/display-name";
import { itemTitleOf, skillTitleOf } from "@/features/files/item-titles";
import { designOf } from "@/features/files/open-node";
import type { OpenItem } from "@/shell/open-item";
import type { SearchResult } from "./api";

/*
 * The palette's preview (W140, right; ./preview-pane.tsx draws it): loaded the first time it
 * shows, so ⌘K stays light for quick-open. Rows the palette lists itself (a file by its name, a
 * task, a chat) preview as the result they would be, without a passage.
 */

const PreviewPane = lazyPart(() => import("./preview-pane").then((module) => ({ default: module.PreviewPane })));

export function PalettePreview(props: ComponentProps<typeof PreviewPane>) {
  return (
    <Suspense fallback={null}>
      <PreviewPane {...props} />
    </Suspense>
  );
}

const base = { path: null, nodeId: null, taskId: null, chatId: null, messageId: null, commentId: null, teamId: null, status: null, matchedIn: "name", snippet: [], updatedAt: "" };

/** A row's item as a result to preview: a file or a design (a project's page as its project), a task, a chat. */
export function previewResult(item: OpenItem, tree: TreeState): SearchResult | null {
  switch (item.kind) {
    case "node": {
      const node = getNode(tree, item.node.id);
      if (!node) return { ...base, kind: "file", title: item.node.name ?? null, nodeId: item.node.id };
      const path = pathOf(tree, node.id) ?? node.path;
      if (designOf(tree, node.id)?.id === node.id) return { ...base, kind: "file", item: "design", title: node.name, path, nodeId: node.id };
      if (isSkillNode(node, tree)) return { ...base, kind: "file", item: "skill", title: skillTitleOf(node, tree), path, nodeId: node.id };
      if (node.kind === "folder") return null;
      const role = fileRole(node, tree);
      if (role === "project" && node.parentId) {
        const folder = getNode(tree, node.parentId);
        return { ...base, kind: "file", item: "project", iconNode: node.parentId, title: folder?.name ?? node.name, path: folder ? (pathOf(tree, folder.id) ?? folder.path) : path, nodeId: node.id };
      }
      if (role === "memory") return { ...base, kind: "file", item: "memory", title: itemTitleOf(node, tree), path, nodeId: node.id };
      return { ...base, kind: "file", title: node.name, path, nodeId: node.id };
    }
    case "design":
      return { ...base, kind: "file", item: "design", title: item.design.name ?? null, nodeId: item.design.id };
    case "task":
      return { ...base, kind: "task", title: item.title ?? null, taskId: item.id, nodeId: item.file?.id ?? null };
    case "chat":
      return { ...base, kind: "chat", title: item.chat.title ?? null, chatId: item.chat.id };
    default:
      return null;
  }
}
