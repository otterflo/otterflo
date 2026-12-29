import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useRouterState, useSearch } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { column } from "@/features/chats/beside/column";
import { validateChatSearch } from "@/features/chats/beside/route";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState, useTreeSyncStatus, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { sourcesQuery } from "@/features/sources/api";
import { isTableTab, parseTableTab } from "@/features/sources/table-tab";
import { at, idFromSlug, workspaceRelativePath } from "@/lib/links";
import { teamsQuery } from "@/lib/api/queries";
import { teamspaceOfTab } from "./page-tabs";
import { mountsQuery } from "@/features/github/api";
import { repoFolders } from "@/features/github/repo-folders";
import { repoTabParam, type RepoTab } from "@/features/github/repo-tabs";
import { childrenOf, getNode } from "@/lib/tree/tree-state";
import { useOpenItem } from "@/shell/use-open-item";
import { ComingIntoView, NothingThere, useKnown } from "./at-address";
import { EditorPanel } from "./editor/editor-panel";
import { EmptyFolder } from "./empty-folder";
import { useTabAbout } from "./files-about";
import { filesStore, useFilesState } from "./files-store";
import { validateAskSearch, type AskSearch } from "@/features/home/ask";
import { FilesHome } from "./home/home-page";
import { workbenchView } from "./home/home-tab";
import { filesParams, linkedTab, namesSomething, opensAt, showsTarget, tabTarget, type FilesParams } from "./tab-address";
import { useFileActions } from "./use-file-actions";
import { useTeamsByRoot } from "./use-teams";
import { HOME_TAB_LIMITS, trimFileTabs } from "@/features/home/home-keeps";

/**
 * The files routes' search. The file is in the path, and `?chat=` is the chat beside it, as on every
 * page (features/chats/beside). On Home, `?ask=1` focuses the ask box (features/home/ask.ts).
 */
export interface FilesSearch extends AskSearch {
  chat?: string;
  /** A repo folder's address only: its tab other than Code (`pulls`, `branches`, `issues`; features/github/repo-tabs.ts). */
  tab?: Exclude<RepoTab, "code">;
  /** A file's address only: opens its History at the change that made this version. It goes from the address once it did. */
  version?: number;
}

export function validateFilesSearch(search: Record<string, unknown>): FilesSearch {
  // `chat` is left out when there's none: a key set to undefined would drop the chat from every link.
  return { ...validateChatSearch(search), tab: repoTabParam(search.tab), version: versionParam(search.version), ...validateAskSearch(search) };
}

function versionParam(value: unknown): number | undefined {
  const version = typeof value === "string" ? Number(value) : value;
  return typeof version === "number" && Number.isSafeInteger(version) && version > 0 ? version : undefined;
}

/**
 * The files workbench (W04): the editor with its tabs, or Home itself with none in view. An empty
 * folder says so instead, with a way to fill it. The URL follows the file in view
 * (`/w/{ws}/files/{name}-{id}`, its name kept up to date), so links to it open it, and one to
 * something that isn't there says so (./at-address.tsx). A chat is beside it as beside every page; one
 * that has the whole width leaves nothing to show here.
 */
export function FilesWorkbench() {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const files = useFilesState(workspace.id);
  const actions = useFileActions();
  const { byRoot } = useTeamsByRoot();
  const search = useSearch({ strict: false }) as FilesSearch;
  const routeParams = useParams({ strict: false }) as FilesParams;
  const pathname = useRouterState({ select: (router) => router.location.pathname });
  const params = filesParams(routeParams, workspaceRelativePath(pathname));
  const linked = linkedTab(params);
  const navigate = useNavigate();
  const opener = useOpenItem();
  const session = useWorkspaceStorage();

  // What the address opens. The tree doesn't know which folders are repos.
  const linkedNode = linked ? state.nodes.get(linked) : undefined;
  const mounts = useQuery({ ...mountsQuery(workspace.id), enabled: linkedNode?.kind === "folder" });
  const named = namesSomething(params);
  const opens = named ? opensAt(params, state, mounts.isPending ? null : (folder) => repoFolders(state, mounts.data ?? []).mountOf(folder) !== null) : undefined;
  const opened = JSON.stringify(opens);
  // By the params: on the way to another page the path is the new one a moment before they are.
  const known = useKnown(JSON.stringify(params), opens === undefined ? undefined : opens !== null, () => (linked ? session?.sync.refresh() : undefined));
  // Nothing is there, and nothing else has come into view since.
  const nothing = (known === "asking" || known === "missing") && files.tabs.active === null;

  // Home keeps at most 20 file tabs (features/home/home-keeps.ts).
  useEffect(() => {
    if (files.tabs.tabs.length > HOME_TAB_LIMITS.files) trimFileTabs(workspace.id);
  }, [files.tabs.tabs.length]);

  // A link to a file opens it once the tree has loaded; then the URL follows the open tab. The
  // workspace's own address is Files Home (W139): arriving there takes the tab out of view, its tabs
  // kept, unless the tab in view has no address of its own (a repo's file at a branch) and Files was open.
  // A design's file address opens its editor here (contracts/design.md, "Where a design opens").
  const linkHandled = useRef(false);
  const lastLinked = useRef<string | undefined>(undefined);
  // Before the page is drawn: the file of the address before this one never shows for a moment.
  useLayoutEffect(() => {
    if (!state.loaded || (named && opens === undefined)) return;
    const store = filesStore(workspace.id);
    const first = !linkHandled.current;
    linkHandled.current = true;
    const before = lastLinked.current;
    lastLinked.current = linked;
    if (!named) {
      const tabHasAddress = target.to !== at.home().to || Boolean(target.params);
      // Home keeps what you open (features/home/home-keeps.ts): arriving at Home shows the tabs
      // opened here or elsewhere, the latest in view, and the address follows it. Home's New screen
      // shows for + New (`?ask=1`), with nothing open, or when the address goes Home from a file.
      if (first ? Boolean(search.ask) : before !== undefined && tabHasAddress) store.goHome();
      return;
    }
    if (!opens) {
      // The tab in view makes room for saying so.
      if (known !== "there") store.goHome();
      return;
    }
    if ("folder" in opens) {
      // It has no page of its own: Home, with the folder open in the tree.
      store.goHome();
      opener.perform({ how: "reveal", activity: "files", folder: opens.folder, link: at.file({ id: opens.folder }) });
      return;
    }
    if (!first && opens.tab === files.tabs.active) return;
    if (state.nodes.has(opens.tab)) actions.show(opens.tab);
    // A table, the Guide or a teamspace's page: a tab of its own, kept (Home keeps what you open).
    else store.openFile(opens.tab);
    // Only a new URL opens a file here; tab changes update the URL below.
  }, [state.loaded, linked, opened]);

  // Also when the file is in view already: the link is to the change.
  const { version } = search;
  useLayoutEffect(() => {
    if (state.loaded && version !== undefined && linkedNode?.kind === "file") filesStore(workspace.id).openHistory(linkedNode.id, version);
  }, [state.loaded, linked, version]);

  // The address of the open tab, with the name the reader sees now (a rename puts it right).
  const tableOpen = isTableTab(files.tabs.active);
  const sources = useQuery({ ...sourcesQuery(workspace.id), enabled: tableOpen });
  const activeNode = files.tabs.active ? state.nodes.get(files.tabs.active) : undefined;
  const sourceName = tableOpen ? sources.data?.find((source) => source.id === parseTableTab(files.tabs.active)?.sourceId)?.name : undefined;
  const teams = useQuery({ ...teamsQuery(workspace.id), enabled: teamspaceOfTab(files.tabs.active) !== null });
  const target = tabTarget(files.tabs.active, {
    file: () => activeNode?.name,
    source: () => sourceName,
    team: (id) => teams.data?.find((team) => team.id === id)?.name,
  });
  const targetKey = target.params ? `${target.to}|${Object.values(target.params).join("|")}` : target.to;
  // A teamspace's name comes with the teams: until then its address stays as it is.
  const showing = showsTarget(params, target) || (teamspaceOfTab(files.tabs.active) !== null && teams.isPending);
  // A repo folder's `?tab=` on an address that isn't a folder's goes, and so does a version once its History is open.
  const stray = version !== undefined || (Boolean(search.tab) && !target.params?.file);
  useEffect(() => {
    // The address of something that isn't there stays: the page is about it.
    if (!linkHandled.current || nothing || (showing && !stray)) return;
    // The store moved on since this render (Home took the tab out of view): the next render decides.
    if (filesStore(workspace.id).getSnapshot().tabs.active !== files.tabs.active) return;
    // `?ask=1` focused an ask box as its page opened: it doesn't follow to another tab, nor a repo folder's
    // `?tab=` (it stays while the address names the same folder, renamed).
    const sameFile = Boolean(target.params?.file) && idFromSlug(target.params?.file) === idFromSlug(params.file);
    void navigate({
      ...target,
      search: (previous: FilesSearch) => ({ ...previous, ask: undefined, version: undefined, ...(sameFile ? {} : { tab: undefined }) }),
      replace: true,
    });
  }, [targetKey, showing, stray, opened, nothing, navigate]);

  // What a message in the chat beside it is about: the thing in view, and in a design the layer picked there.
  useTabAbout(files.tabs.active);

  const selected = files.selectedId ? getNode(state, files.selectedId) : undefined;
  const emptyFolder =
    state.loaded && files.tabs.active === null && selected?.kind === "folder" && childrenOf(state, selected.id).length === 0
      ? selected
      : null;
  // It has the page to itself without a tab: a chat goes beside it.
  const showsFolder = emptyFolder !== null;
  useLayoutEffect(() => {
    column.showsInHome(showsFolder);
    return () => column.showsInHome(false);
  }, [showsFolder]);
  // Storage can't be reached: Home says so, and tries again. What the address names comes when the files do.
  const { status } = useTreeSyncStatus();
  const [failed, setFailed] = useState(false);
  if (status === "error" && !failed) setFailed(true);

  if (emptyFolder) return <EmptyFolder key={emptyFolder.id} folder={emptyFolder} team={byRoot.get(emptyFolder.rootId)} />;
  if (nothing && known === "missing") return <NothingThere part={params.file ?? params.table ?? params.teamspace ?? ""} />;
  if (files.tabs.active === null && named && (nothing || !state.loaded || opens === undefined) && !(failed && !state.loaded)) return <ComingIntoView />;

  // With no file in view, Files Home (W139), or the chat named in the address, which has the whole width.
  const view = workbenchView({ activeTab: files.tabs.active, chatId: search.chat });
  if (view === "home") return <FilesHome />;
  if (view === "chat") return null;
  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1">
      <EditorPanel />
    </ShortcutScope>
  );
}
