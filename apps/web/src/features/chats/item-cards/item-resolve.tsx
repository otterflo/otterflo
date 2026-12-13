import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useSyncExternalStore } from "react";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { WorkspaceIcon } from "@otterflo/ui/components/workspace-icon";
import { buttonVariants } from "@otterflo/ui/components/button";
import { HugeiconsIcon, MessageCircleIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { emptyTree, nodeAtPath, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { openingHref, openingOf, projectTasksOpening, taskFileOf, useCurrentActivity, type OpenItem } from "@/shell/open-item";
import { currentPath, fileRole } from "@/features/files/display-name";
import { FileIcon } from "@/features/files/file-icon";
import { NodeIcon } from "@/features/files/node-icon";
import { ItemIcon, iconNodeId } from "@/features/icons";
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
import { ItemLoading, ItemShaped, openHere, type ItemShape } from "./item-card";
import type { ItemRef } from "./item-links";
import { chatFacts, nodeFacts, pluginFacts, projectFacts, routineFacts, tableFacts, taskFacts } from "./item-views";

/*
 * Each kind of item, read the way its own screen reads it (the same queries, so a task already on
 * screen doesn't load again), drawn as a card or a chip. While it loads: the shape's skeleton. An
 * item that isn't there, or that the person can't see: `fallback`, what the answer said, never an
 * error. Everything here acts as the person: the API and the tree show them only what they may see.
 *
 * Each opens where shell/open-item.ts says, from the activity the tab shows: a task named in a
 * chat in Files opens its task page in Files, the same chip in Chats opens Tasks.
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

/** Where an item opens from here (shell/open-item.ts): its link, and the click that opens it. */
function useOpening(): (item: OpenItem) => { href: string; onOpen: () => void } {
  const items = useItems();
  const tree = useTree();
  const from = useCurrentActivity();
  return (item) => {
    const opening = openingOf(from, item, { tree, chat: items.chatId });
    return { href: openingHref(items.place.slug, opening), onOpen: () => items.open(opening) };
  };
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
  const tree = useTree();
  const opening = useOpening();
  const task = useQuery({ ...taskQuery(items.workspaceId, taskId), ...ONCE });
  if (task.isPending) return <ItemLoading shape={shape} fallback={fallback} />;
  if (!task.data?.id) return fallback;
  // In Files, its task file: the task page there.
  const { href, onOpen } = opening({ kind: "task", id: task.data.id, title: task.data.title, file: taskFileOf(task.data, tree) });
  const icon = task.data.status ? <TaskStatusIcon status={task.data.status} /> : <FileIcon name="task.md" />;
  return <ItemShaped shape={shape} href={href} icon={icon} facts={taskFacts(task.data, items.now)} onOpen={onOpen} label={label} />;
}

// Projects ------------------------------------------------------------------------------------

/**
 * A project: its card is the project's overview (First Light, "05 Chat + Project"): its mark and
 * name, "Project overview", and View tasks, which opens the project's Tasks tab. Its chip says its
 * team and progress.
 */
function ProjectShape({ project, shape, label }: { project: Project; shape: ItemShape; label?: ReactNode }) {
  const items = useItems();
  const opening = useOpening();
  const teams = useQuery(teamsQuery(items.workspaceId));
  const team = project.teamId ? teams.data?.find((candidate) => candidate.id === project.teamId) : undefined;
  // In Files, its folder in the tree.
  const { href, onOpen } = opening({ kind: "project", project, folder: project.nodeId ? { id: project.nodeId, name: project.name } : null });
  const facts = projectFacts(project, team?.name);
  if (shape !== "card") return <ItemShaped shape={shape} href={href} icon={<ProjectIcon project={project} />} facts={facts} onOpen={onOpen} label={label} />;
  const tasks = projectTasksOpening(project);
  const viewTasks = (
    <a
      href={openingHref(items.place.slug, tasks)}
      onClick={(event) => openHere(event, () => items.open(tasks))}
      className={cn(buttonVariants({ variant: "ghost" }), "h-8 bg-tint px-2.5 text-xs text-tint-foreground no-underline hover:bg-tint-hover focus-visible:bg-tint-hover")}
    >
      View tasks
    </a>
  );
  return (
    <ItemShaped shape="card" href={href} icon={<ProjectIcon project={project} />} facts={{ ...facts, meta: ["Project overview"] }} onOpen={onOpen} action={viewTasks} />
  );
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
 * In Files a design opens in its editor and a folder in the tree; elsewhere a design opens full
 * width in Design, and a file or a folder in Files beside the chat (shell/open-item.ts).
 */
function NodeShape({ node, shape, label }: { node: TreeNode; shape: ItemShape; label?: ReactNode }) {
  const tree = useTree();
  const opening = useOpening();
  const role = fileRole(node, tree);
  const { href, onOpen } = opening({ kind: "node", node });
  return (
    <ItemShaped
      shape={shape}
      href={href}
      icon={
        role === "project" || role === "projectFolder" ? (
          <ItemIcon nodeId={iconNodeId(node, role)} fallback={<ProjectIcon />} />
        ) : (
          <NodeIcon name={node.name} mediaType={node.mediaType} role={role} />
        )
      }
      facts={nodeFacts(node, tree)}
      onOpen={onOpen}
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
  const opening = useOpening();
  const chat = useQuery({ ...chatQuery(chatId), ...ONCE });
  if (chat.isPending) return <ItemLoading shape={shape} fallback={fallback} />;
  if (!chat.data || chat.data.workspaceId !== items.workspaceId) return fallback;
  // In Files, beside the file in its chat column.
  const { href, onOpen } = opening({ kind: "chat", chat: chat.data });
  const icon = <HugeiconsIcon icon={MessageCircleIcon} strokeWidth={1.5} aria-hidden />;
  return <ItemShaped shape={shape} href={href} icon={icon} facts={chatFacts(chat.data, items.now)} onOpen={onOpen} label={label} />;
}

/** A routine: its name; its schedule. */
export function RoutineItem({ routineId, shape, fallback, label }: ShapeProps & { routineId: string }) {
  const items = useItems();
  const opening = useOpening();
  const routine = useQuery({ ...routineQuery(items.workspaceId, routineId), ...ONCE });
  if (routine.isPending) return <ItemLoading shape={shape} fallback={fallback} />;
  if (!routine.data) return fallback;
  const { href, onOpen } = opening({ kind: "routine", routine: routine.data });
  const icon = <HugeiconsIcon icon={RoutineIcon} strokeWidth={1.5} aria-hidden />;
  return <ItemShaped shape={shape} href={href} icon={icon} facts={routineFacts(routine.data)} onOpen={onOpen} label={label} />;
}

// Plugins and tables --------------------------------------------------------------------------

/** A database in Plugins: its name; what it is. */
export function DatabaseItem({ sourceId, shape, fallback, label }: ShapeProps & { sourceId: string }) {
  const items = useItems();
  const opening = useOpening();
  const sources = useQuery(sourcesQuery(items.workspaceId));
  if (sources.isPending) return <ItemLoading shape={shape} fallback={fallback} />;
  const source = sources.data?.find((candidate) => candidate.id === sourceId);
  if (!source) return fallback;
  const { href, onOpen } = opening({ kind: "database", source });
  const icon = <ProviderTile provider={source.kind} connectedDatabase size={shape === "card" ? 20 : 14} />;
  return <ItemShaped shape={shape} href={href} icon={icon} ownTile facts={pluginFacts(source.name, "Postgres database")} onOpen={onOpen} label={label} />;
}

/** An app account in Plugins: its handle; its provider. */
export function AccountItem({ accountId, shape, fallback, label }: ShapeProps & { accountId: string }) {
  const opening = useOpening();
  const account = useQuery({ ...accountQuery(accountId), ...ONCE });
  if (account.isPending) return <ItemLoading shape={shape} fallback={fallback} />;
  if (!account.data) return fallback;
  const { href, onOpen } = opening({ kind: "account", account: { id: account.data.id, handle: account.data.handle } });
  const icon = <ProviderTile provider={account.data.provider} name={account.data.providerName} size={shape === "card" ? 20 : 14} />;
  return (
    <ItemShaped
      shape={shape}
      href={href}
      icon={icon}
      ownTile
      facts={pluginFacts(account.data.handle || account.data.name, account.data.providerName)}
      onOpen={onOpen}
      label={label}
    />
  );
}

/** A database's table, open in Files: its name; its database. */
export function TableItem({ sourceId, tableId, shape, fallback, label }: ShapeProps & { sourceId: string; tableId: string }) {
  const items = useItems();
  const opening = useOpening();
  const sources = useQuery(sourcesQuery(items.workspaceId));
  if (sources.isPending) return <ItemLoading shape={shape} fallback={fallback} />;
  const source = sources.data?.find((candidate) => candidate.id === sourceId);
  if (!source) return fallback;
  const { href, onOpen } = opening({ kind: "table", source, tableId });
  const icon = <WorkspaceIcon kind="table" size={shape === "card" ? 20 : 14} />;
  return <ItemShaped shape={shape} href={href} icon={icon} facts={tableFacts(tableId, source.name)} onOpen={onOpen} label={label} />;
}
