import { useQuery } from "@tanstack/react-query";
import { usePageAbout, type About } from "@/features/chats/beside/about";
import { aboutDesign } from "@/features/design/about-design";
import { projectFolderOf } from "@/features/design/designs/panel-groups";
import { artboardNodes } from "@/features/design/model/design-files";
import { useMounts } from "@/features/github/api";
import { mountAt, parseCodeTab } from "@/features/github/format";
import type { RepoMount } from "@/features/github/types";
import { parseTableTab, tableName } from "@/features/sources/table-tab";
import { projectsQuery } from "@/features/tasks/queries";
import { useTaskFiles } from "@/features/tasks/task-files";
import { aboutProject, aboutTask } from "@/features/tasks/work-about";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode, nodeAtPath, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { currentPath, isDesignNode, isProjectFilePath, isSkillNode } from "./display-name";
import { itemTitleOf } from "./item-titles";
import { askOfTeam, isGuideTab, pageTabContext, teamspaceOfTab } from "./page-tabs";
import { useCanWrite } from "./use-teams";

/*
 * What a message in the chat beside an open tab is about (features/chats/beside/about.ts): the thing
 * in it, by the id its own kind has. What is picked in it, a design's layer say, the thing's own view
 * tells (features/design/about-design.ts).
 */

export interface TabFacts {
  tree: TreeState;
  teams: readonly Pick<Team, "id" | "name" | "rootId">[];
  /** The readable ID of a task's file, `MKT-12`; undefined until the tasks have loaded. */
  taskId: (nodeId: string) => string | undefined;
  /** The project a folder is; undefined until the projects have loaded. */
  projectId: (folderId: string | null) => string | undefined;
  /** The repositories in Files; none until they have loaded. */
  mounts: readonly RepoMount[];
  canWrite: (node: TreeNode) => boolean;
}

/** What the thing in a tab is called: "Roadmap", "contacts". Empty while its name loads. */
export function tabTitle(tabId: string, { tree, teams }: Pick<TabFacts, "tree" | "teams">): string {
  const table = parseTableTab(tabId);
  if (table) return tableName(table.tableId);
  if (isGuideTab(tabId)) return "Guide";
  const code = parseCodeTab(tabId);
  if (code) return code.path.split("/").pop() ?? code.path;
  const team = pageTabContext(tabId, teams);
  if (team) return team.name;
  const node = getNode(tree, tabId);
  return node ? itemTitleOf(node, tree) : "";
}

/** The repository a tab is of: its folder, or one of its files. */
const repoOfTab = (tabId: string, { tree, mounts }: Pick<TabFacts, "tree" | "mounts">): RepoMount | null => {
  const code = parseCodeTab(tabId);
  if (code) return mounts.find(({ id }) => id === code.mountId) ?? null;
  const node = getNode(tree, tabId);
  return node?.kind === "folder" ? mountAt(mounts, currentPath(node, tree)) : null;
};

/** The thing in a tab; null for one that is nothing of its own to ask about: the Guide, a folder. A repository's file is about the repository: agents know them by that. */
export function aboutTab(tabId: string | null, facts: TabFacts): About | null {
  if (!tabId) return null;
  const repo = repoOfTab(tabId, facts);
  if (repo) return { kind: "repo", id: repo.id, label: repo.name, placeholder: "What should change?" };
  const label = tabTitle(tabId, facts);
  const table = parseTableTab(tabId);
  if (table) return { kind: "table", id: `${table.sourceId}/${table.tableId}`, label };
  const team = pageTabContext(tabId, facts.teams);
  if (team) return { kind: "node", id: team.nodeId, label, placeholder: askOfTeam(label) };
  const { tree } = facts;
  const node = getNode(tree, tabId);
  if (node && isDesignNode(node, tree)) return aboutDesign({ id: node.id, name: label, rootId: node.rootId }, artboardNodes(tree, node.id).length, facts.canWrite(node));
  if (!node || (node.kind !== "file" && !isSkillNode(node, tree))) return null;
  const task = facts.taskId(node.id);
  if (task) return aboutTask({ id: task, title: label, nodeId: node.id });
  const project = isProjectFilePath(currentPath(node, tree)) ? facts.projectId(node.parentId) : undefined;
  if (project) return aboutProject({ id: project, name: label, nodeId: node.parentId });
  return { kind: "node", id: node.id, label };
}

/** The folder a new chat beside a tab works in: the project the thing lies in, else its team's. */
export function folderOfTab(tabId: string | null, { tree, teams, mounts = [] }: Pick<TabFacts, "tree" | "teams"> & Partial<Pick<TabFacts, "mounts">>): string | null {
  if (!tabId) return null;
  const team = pageTabContext(tabId, teams);
  if (team) return team.nodeId;
  const repo = repoOfTab(tabId, { tree, mounts });
  const node = repo ? nodeAtPath(tree, repo.path) : getNode(tree, tabId);
  return node ? (projectFolderOf(tree, node)?.id ?? node.rootId) : null;
}

const NO_MOUNTS: readonly RepoMount[] = [];

/** Says what the open tab is about to the chat beside it, and answers with the thing's name. */
export function useTabAbout(tabId: string | null): string {
  const { workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const node = tabId ? getNode(tree, tabId) : undefined;
  const teams = useQuery({ ...teamsQuery(workspace.id), enabled: teamspaceOfTab(tabId) !== null });
  const projects = useQuery({ ...projectsQuery(workspace.id), enabled: Boolean(node && isProjectFilePath(currentPath(node, tree))) });
  const tasks = useTaskFiles();
  const mounts = useMounts(workspace.id).data ?? NO_MOUNTS;
  const canWrite = useCanWrite();
  const facts: TabFacts = {
    tree,
    teams: teams.data ?? [],
    taskId: (id) => (node?.id === id ? (tasks.taskOf(node)?.id ?? undefined) : undefined),
    projectId: (folderId) => projects.data?.find((project) => project.nodeId === folderId)?.id,
    mounts,
    canWrite: (each) => canWrite(each.rootId, each.id),
  };
  usePageAbout(aboutTab(tabId, facts), folderOfTab(tabId, facts));
  return tabId ? tabTitle(tabId, facts) : "";
}
