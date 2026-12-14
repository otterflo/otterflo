import { useQuery } from "@tanstack/react-query";
import type { TreeNode } from "@/lib/tree/tree-state";
import { currentPath, fileRole } from "@/features/files/display-name";
import { projectsQuery } from "@/features/tasks/queries";
import { TASK_FILE_KEY, useItems, useTree } from "../item-resolve";
import type { ItemRef } from "../item-links";
import { nodeKind } from "../item-views";
import type { RecordKindProps } from "./kinds/common";
import { ChatRecord } from "./kinds/chat-row";
import { DesignRecord } from "./kinds/design-row";
import { FileRecord } from "./kinds/file-row";
import { FolderRecord } from "./kinds/folder-row";
import { AccountRecord, DatabaseRecord } from "./kinds/plugin-row";
import { ProjectRecord, ProjectRow } from "./kinds/project-row";
import { RoutineRecord } from "./kinds/routine-row";
import { TableRecord } from "./kinds/table-row";
import { TaskRecord } from "./kinds/task-row";
import { RecordRowSkeleton } from "./record-row";

/*
 * A record a link points at (../item-links.ts), as its kind's row (./kinds). A node of the tree is
 * read by what it is: a task's file as its task, a project's folder as its project, a design, a
 * folder or a file.
 */

export function RecordItem({ item, ...props }: RecordKindProps & { item: ItemRef }) {
  switch (item.kind) {
    case "task":
      return <TaskRecord taskId={item.taskId} {...props} />;
    case "project":
      return <ProjectRecord projectId={item.projectId} {...props} />;
    case "node":
      return <NodeRecord nodeId={item.nodeId} {...props} />;
    case "chat":
      return <ChatRecord chatId={item.chatId} {...props} />;
    case "routine":
      return <RoutineRecord routineId={item.routineId} {...props} />;
    case "database":
      return <DatabaseRecord sourceId={item.sourceId} {...props} />;
    case "account":
      return <AccountRecord accountId={item.accountId} {...props} />;
    case "table":
      return <TableRecord sourceId={item.sourceId} tableId={item.tableId} {...props} />;
  }
}

function NodeRecord({ nodeId, rowId, note, fallback }: RecordKindProps & { nodeId: string }) {
  const tree = useTree();
  if (!tree.loaded) return <RecordRowSkeleton />;
  const node = tree.nodes.get(nodeId);
  if (!node) return <>{fallback}</>;
  const role = fileRole(node, tree);
  const kind = nodeKind(role);
  const asNode =
    kind === "design" ? (
      <DesignRecord node={node} rowId={rowId} note={note} />
    ) : kind === "folder" ? (
      <FolderRecord node={node} rowId={rowId} note={note} />
    ) : (
      <FileRecord node={node} rowId={rowId} note={note} />
    );
  if (role === "task") {
    const key = TASK_FILE_KEY.exec(node.name)?.[1];
    return key ? <TaskRecord taskId={key.toUpperCase()} rowId={rowId} note={note} fallback={asNode} /> : asNode;
  }
  if (role === "projectFolder") return <ProjectFolderRecord node={node} rowId={rowId} note={note} fallback={asNode} />;
  return asNode;
}

/** A project's folder as its project in Work, when Work has one for it; else the folder. */
function ProjectFolderRecord({ node, rowId, note, fallback }: RecordKindProps & { node: TreeNode }) {
  const items = useItems();
  const tree = useTree();
  const projects = useQuery(projectsQuery(items.workspaceId));
  if (projects.isPending) return <RecordRowSkeleton />;
  const path = currentPath(node, tree).toLowerCase();
  const project = projects.data?.find((candidate) => candidate.nodeId === node.id || candidate.path.toLowerCase() === path);
  return project ? <ProjectRow project={project} rowId={rowId} note={note} /> : <>{fallback}</>;
}
