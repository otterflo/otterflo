import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useSyncExternalStore } from "react";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { GridTableIcon, HugeiconsIcon, MessageCircleIcon } from "@otterflo/ui/lib/icons";
import { teamsQuery } from "@/lib/api/queries";
import { at, pathIn } from "@/lib/links";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { emptyTree, nodeAtPath, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { currentPath, fileRole } from "@/features/files/display-name";
import { FileIcon } from "@/features/files/file-icon";
import { NodeIcon } from "@/features/files/node-icon";
import { designOf, nodeTarget } from "@/features/files/open-node";
import { accountQuery } from "@/features/plugins/api";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { routineQuery } from "@/features/routines/api";
import { RoutineIcon } from "@/features/routines/bits";
import { sourcesQuery } from "@/features/sources/api";
import { projectsQuery, taskQuery } from "@/features/tasks/queries";
import type { Project } from "@/features/tasks/types";
import { ProjectIcon } from "@/features/tasks/work-icons";
import { chatQuery } from "../api";
import { type ChatItems, useChatItems } from "./item-context";
import { ItemLoading, ItemShaped, type ItemShape } from "./item-card";
import type { ItemRef } from "./item-links";
import { chatFacts, nodeFacts, nodeKind, pluginFacts, projectFacts, routineFacts, tableFacts, taskFacts } from "./item-views";

/*
 * Each kind of item, read the way its own screen reads it (the same queries, so a task already on
 * screen doesn't load again), drawn as a card or a chip. While it loads: the shape's skeleton. An
 * item that isn't there, or that the person can't see: `fallback`, what the answer said, never an
 * error. Everything here acts as the person: the API and the tree show them only what they may see.
 */

/**
 * How a card asks for its item: once. A key or a link that isn't an item the person can see answers
 * 404 or 403 at once, so no retries, and no second ask when the answer draws again; cards don't
 * poll (the item's own screen does, and shares what it reads).
 */
const ONCE = { retry: false, retryOnMount: false, refetchInterval: false } as const;

interface ShapeProps {
  shape: ItemShape;
  /** What shows when the item can't be shown: the link or the text as written. */
  fallback: ReactNode;
  /** For the `text` shape: the words that link (a file's name as a step wrote it, a task's key). */
  label?: ReactNode;
}

/** `?chat=` on a Files address, so the file opens beside the chat it was named in. */
function besideChat(path: string, chatId: string | null): string {
  return chatId ? `${path}?chat=${encodeURIComponent(chatId)}` : path;
}

/** An item a link points at. `label`: the words that link, for the `text` shape (a run's summary). */
export function LinkedItem({ item, shape, fallback, label }: ShapeProps & { item: ItemRef }) {
  switch (item.kind) {
    case "task":
      return <TaskItem taskId={item.taskId} shape={shape} fallback={fallback} label={label} />;
    case "project":
      return <ProjectItem projectId={item.projectId} shape={shape} fallback={fallback} label={label} />;
    case "node":
      return <NodeItem nodeId={item.nodeId} shape={shape} fallback={fallback} label={label} />;
    case "chat":
      return <ChatItem chatId={item.chatId} shape={shape} fallback={fallback} label={label} />;
    case "routine":
      return <RoutineItem routineId={item.routineId} shape={shape} fallback={fallback} label={label} />;
    case "database":
      return <DatabaseItem sourceId={item.sourceId} shape={shape} fallback={fallback} label={label} />;
    case "account":
      return <AccountItem accountId={item.accountId} shape={shape} fallback={fallback} label={label} />;
    case "table":
      return <TableItem sourceId={item.sourceId} tableId={item.tableId} shape={shape} fallback={fallback} label={label} />;
  }
}

/** Shorthand for the components below: the chat's items context, which ChatMarkdown always gives. */
function useItems(): ChatItems {
  const items = useChatItems();
  if (!items) throw new Error("Item cards draw inside a chat answer (features/chats/chat-markdown.tsx).");
  return items;
}

const noSubscribe = () => () => undefined;

/**
 * The workspace's tree: the one a gallery or a test gives, else the live one (as useTreeState
 * reads it, with a snapshot for server rendering too).
 */
function useTree(): TreeState {
  const given = useChatItems()?.tree;
  const session = useWorkspaceStorage();
  const snapshot = () => given ?? session?.tree.getState() ?? emptyTree;
  return useSyncExternalStore(given ? noSubscribe : (session?.tree.subscribe ?? noSubscribe), snapshot, snapshot);
}

// Tasks ---------------------------------------------------------------------------------------

/** A task by its key (`MKT-1`): status icon, key and title; status · assignee · due · priority. */
export function TaskItem({ taskId, shape, fallback, label }: ShapeProps & { taskId: string }) {
  const items = useItems();
  const task = useQuery({ ...taskQuery(items.workspaceId, taskId), ...ONCE });
  if (task.isPending) return <ItemLoading shape={shape} fallback={fallback} />;
  if (!task.data?.id) return fallback;
  const href = pathIn(items.place.slug, at.task({ id: task.data.id, title: task.data.title }));
  const icon = task.data.status ? <TaskStatusIcon status={task.data.status} /> : <FileIcon name="task.md" />;
  return <ItemShaped shape={shape} href={href} icon={icon} facts={taskFacts(task.data, items.now)} onOpen={() => items.go(href)} label={label} />;
}

// Projects ------------------------------------------------------------------------------------

function ProjectShape({ project, shape, label }: { project: Project; shape: ItemShape; label?: ReactNode }) {
  const items = useItems();
  const teams = useQuery(teamsQuery(items.workspaceId));
  const team = project.teamId ? teams.data?.find((candidate) => candidate.id === project.teamId) : undefined;
  const href = pathIn(items.place.slug, at.project(project));
  return <ItemShaped shape={shape} href={href} icon={<ProjectIcon />} facts={projectFacts(project, team?.name)} onOpen={() => items.go(href)} label={label} />;
}

/** A project: its icon and name; its team · done/total tasks. */
export function ProjectItem({ projectId, shape, fallback, label }: ShapeProps & { projectId: string }) {
  const items = useItems();
  const projects = useQuery(projectsQuery(items.workspaceId));
  if (projects.isPending) return <ItemLoading shape={shape} fallback={fallback} />;
  const project = projects.data?.find((candidate) => candidate.id === projectId);
  return project ? <ProjectShape project={project} shape={shape} label={label} /> : fallback;
}

// Files, folders and designs ------------------------------------------------------------------

/**
 * A file, a folder or a design as itself: NodeIcon and name; its path (a design: its artboards).
 * A design, or a file inside one, opens full width in Design, without the chat beside it
 * (features/files/open-node.ts).
 */
function NodeShape({ node, shape, label }: { node: TreeNode; shape: ItemShape; label?: ReactNode }) {
  const items = useItems();
  const tree = useTree();
  const role = fileRole(node, tree);
  const inDesign = designOf(tree, node.id) !== null;
  const href = pathIn(items.place.slug, nodeTarget(tree, node));
  const open = () => {
    if (nodeKind(role) === "folder" && !inDesign) {
      // A folder opens nowhere: Files shows it in the explorer, the chat still beside the file.
      items.revealFolder(node.id);
      items.go(besideChat(pathIn(items.place.slug, at.home()), items.chatId));
      return;
    }
    items.go(inDesign ? href : besideChat(href, items.chatId));
  };
  return (
    <ItemShaped
      shape={shape}
      href={href}
      icon={<NodeIcon name={node.name} mediaType={node.mediaType} role={role} />}
      facts={nodeFacts(node, tree)}
      onOpen={open}
      label={label}
    />
  );
}

/** `MKT-12 Draft launch emails.md` → `MKT-12`: the key a task's file is named with. */
const TASK_FILE_KEY = /^([A-Za-z]{2,5}-[0-9]{1,9})(?:\s|\.md$)/i;

/**
 * A node of the tree, by id: a task's file shows as its task, a folder with project.md as its
 * project, a folder with design.json as a design, any other as the file or folder it is.
 */
export function NodeItem({ nodeId, shape, fallback, label }: ShapeProps & { nodeId: string }) {
  const tree = useTree();
  if (!tree.loaded) return <ItemLoading shape={shape} fallback={fallback} />;
  const node = tree.nodes.get(nodeId);
  if (!node) return fallback;
  const role = fileRole(node, tree);
  const asFile = <NodeShape node={node} shape={shape} label={label} />;
  if (role === "task") {
    const key = TASK_FILE_KEY.exec(node.name)?.[1];
    return key ? <TaskItem taskId={key.toUpperCase()} shape={shape} fallback={asFile} label={label} /> : asFile;
  }
  if (role === "projectFolder") return <ProjectFolderItem node={node} shape={shape} fallback={asFile} label={label} />;
  return asFile;
}

/** A project's folder as its project in Work, when Work has one for it. */
function ProjectFolderItem({ node, shape, fallback, label }: ShapeProps & { node: TreeNode }) {
  const items = useItems();
  const tree = useTree();
  const projects = useQuery(projectsQuery(items.workspaceId));
  if (projects.isPending) return <ItemLoading shape={shape} fallback={fallback} />;
  const path = currentPath(node, tree);
  const project = projects.data?.find((candidate) => candidate.nodeId === node.id || candidate.path.toLowerCase() === path.toLowerCase());
  return project ? <ProjectShape project={project} shape={shape} label={label} /> : fallback;
}

/** A path an agent wrote as code (`/Marketing/campaigns/x.md`), when the tree has it. */
export function PathItem({ path, shape, fallback, label }: ShapeProps & { path: string }) {
  const tree = useTree();
  if (!tree.loaded) return <ItemLoading shape={shape} fallback={fallback} />;
  const node = nodeAtPath(tree, path);
  return node ? <NodeItem nodeId={node.id} shape={shape} fallback={fallback} label={label} /> : fallback;
}

// Chats and routines --------------------------------------------------------------------------

/** A chat: its title; when it last moved. */
export function ChatItem({ chatId, shape, fallback, label }: ShapeProps & { chatId: string }) {
  const items = useItems();
  const chat = useQuery({ ...chatQuery(chatId), ...ONCE });
  if (chat.isPending) return <ItemLoading shape={shape} fallback={fallback} />;
  if (!chat.data || chat.data.workspaceId !== items.workspaceId) return fallback;
  const href = pathIn(items.place.slug, at.chat(chat.data));
  const icon = <HugeiconsIcon icon={MessageCircleIcon} strokeWidth={1.5} aria-hidden />;
  return <ItemShaped shape={shape} href={href} icon={icon} facts={chatFacts(chat.data, items.now)} onOpen={() => items.go(href)} label={label} />;
}

/** A routine: its name; its schedule. */
export function RoutineItem({ routineId, shape, fallback, label }: ShapeProps & { routineId: string }) {
  const items = useItems();
  const routine = useQuery({ ...routineQuery(items.workspaceId, routineId), ...ONCE });
  if (routine.isPending) return <ItemLoading shape={shape} fallback={fallback} />;
  if (!routine.data) return fallback;
  const href = pathIn(items.place.slug, at.routine(routine.data));
  const icon = <HugeiconsIcon icon={RoutineIcon} strokeWidth={1.5} aria-hidden />;
  return <ItemShaped shape={shape} href={href} icon={icon} facts={routineFacts(routine.data)} onOpen={() => items.go(href)} label={label} />;
}

// Plugins and tables --------------------------------------------------------------------------

/** A database in Plugins: its name; what it is. */
export function DatabaseItem({ sourceId, shape, fallback, label }: ShapeProps & { sourceId: string }) {
  const items = useItems();
  const sources = useQuery(sourcesQuery(items.workspaceId));
  if (sources.isPending) return <ItemLoading shape={shape} fallback={fallback} />;
  const source = sources.data?.find((candidate) => candidate.id === sourceId);
  if (!source) return fallback;
  const href = pathIn(items.place.slug, at.database(source));
  const icon = <ProviderTile provider={source.kind} size={shape === "card" ? 28 : 14} />;
  return <ItemShaped shape={shape} href={href} icon={icon} ownTile facts={pluginFacts(source.name, "Postgres database")} onOpen={() => items.go(href)} label={label} />;
}

/** An app account in Plugins: its handle; its provider. */
export function AccountItem({ accountId, shape, fallback, label }: ShapeProps & { accountId: string }) {
  const items = useItems();
  const account = useQuery({ ...accountQuery(accountId), ...ONCE });
  if (account.isPending) return <ItemLoading shape={shape} fallback={fallback} />;
  if (!account.data) return fallback;
  const href = pathIn(items.place.slug, at.pluginAccount({ id: account.data.id, handle: account.data.handle }));
  const icon = <ProviderTile provider={account.data.provider} name={account.data.providerName} size={shape === "card" ? 28 : 14} />;
  return (
    <ItemShaped
      shape={shape}
      href={href}
      icon={icon}
      ownTile
      facts={pluginFacts(account.data.handle || account.data.name, account.data.providerName)}
      onOpen={() => items.go(href)}
      label={label}
    />
  );
}

/** A database's table, open in Files: its name; its database. */
export function TableItem({ sourceId, tableId, shape, fallback, label }: ShapeProps & { sourceId: string; tableId: string }) {
  const items = useItems();
  const sources = useQuery(sourcesQuery(items.workspaceId));
  if (sources.isPending) return <ItemLoading shape={shape} fallback={fallback} />;
  const source = sources.data?.find((candidate) => candidate.id === sourceId);
  if (!source) return fallback;
  const href = pathIn(items.place.slug, at.table(source, tableId));
  const icon = <HugeiconsIcon icon={GridTableIcon} strokeWidth={1.5} aria-hidden />;
  return <ItemShaped shape={shape} href={href} icon={icon} facts={tableFacts(tableId, source.name)} onOpen={() => items.go(besideChat(href, items.chatId))} label={label} />;
}
