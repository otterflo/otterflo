import { cn } from "@otterflo/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { useParams, useRouterState, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo } from "react";
import { Avatar, AvatarFallback, AvatarGroup, AvatarGroupCount } from "@otterflo/ui/components/avatar";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { FolderLibraryIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { membersQuery, teamsQuery } from "@/lib/api/queries";
import type { Member, Team } from "@/lib/api/types";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
import { idFromSlug } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { useOpenItem } from "@/shell/use-open-item";
import { childrenOf } from "@/lib/tree/tree-state";
import { useFileActions } from "@/features/files/use-file-actions";
import { filesHomeQuery } from "@/features/files/home/api";
import { isHiddenPath } from "@/features/files/home/group";
import { teamPluginsQuery } from "@/features/plugins/api";
import { canUseLine } from "@/features/plugins/teamspace";
import { TeamspacePlugins } from "@/features/plugins/teamspace-plugins";
import { projectsQuery } from "@/features/tasks/queries";
import { tasksUi } from "@/features/tasks/tasks-ui";
import { ItemIcon, PAGE_HEADER_GROUP, TeamIconPicker } from "@/features/icons";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { Button } from "@otterflo/ui/components/button";
import { Placeholder } from "@/routes/placeholder";
import type { AskSearch } from "./ask";
import { AskHero, HERO_HEIGHT } from "./hero";
import { teamSuggestions } from "./suggestions";
import { progressLine, progressShare, teamProjects, type TeamProject } from "./teamspaces";
import { itemTitle } from "./words";
import { WindowDragRow } from "@/shell/window-chrome";

/*
 * A teamspace's page (Paper "Teamspace plugins · Sales", 3SGX-0), `/w/{ws}/teamspaces/{name}-{id}`:
 * the team's square, name and counts with its people; the ask box centered, asking in the
 * teamspace (its folder attached; the chip says what its agents can use), with suggestions from the
 * team's work and the ways to start something in its folder; the nudge to connect your own account
 * of a plugin the team uses each person's own of; its plugins (`#plugins`); and its projects, the
 * folders in its Projects folder, with their progress.
 */

/** The team's people: everyone for General, else those whose teams include it. */
export function teamMembers(team: Pick<Team, "id" | "isGeneral">, members: ReadonlyArray<Member & { teamIds?: string[] }>): Member[] {
  return team.isGeneral ? [...members] : members.filter((member) => member.teamIds?.includes(team.id));
}

/** "5 members · 2 projects · 3 plugins". */
export function teamCountsLine(counts: { members: number | null; projects: number; plugins: number | null }): string {
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
  return [counts.members !== null ? plural(counts.members, "member") : null, plural(counts.projects, "project"), counts.plugins !== null ? plural(counts.plugins, "plugin") : null]
    .filter(Boolean)
    .join(" · ");
}

export function TeamspacePage() {
  const { workspace, me } = useActiveWorkspace();
  const params = useParams({ strict: false }) as { teamspace?: string };
  const search = useSearch({ strict: false }) as AskSearch;
  const teamId = idFromSlug(params.teamspace);
  const teams = useQuery(teamsQuery(workspace.id));
  const team = teams.data?.find((each) => each.id === teamId) ?? null;
  if (teams.isPending) return <TeamspaceSkeleton />;
  if (!team) return <Placeholder title="This teamspace isn't here, or you can't open it" />;
  return <TeamspaceView key={team.id} team={team} workspaceId={workspace.id} workspaceName={workspace.name} me={me.user.id} ask={Boolean(search.ask)} />;
}

function TeamspaceView({ team, workspaceId, workspaceName, me, ask }: { team: Team; workspaceId: string; workspaceName: string; me: string; ask: boolean }) {
  const state = useTreeState();
  const opener = useOpenItem();
  const actions = useFileActions();
  const hash = useRouterState({ select: (router) => router.location.hash });
  const members = useQuery(membersQuery(workspaceId));
  const projects = useQuery({ ...projectsQuery(workspaceId), retry: false, staleTime: 60_000 });
  const home = useQuery({ ...filesHomeQuery(workspaceId), refetchInterval: false });
  // The same read as the Plugins section below (features/plugins/teamspace-plugins), for the counts and "Can use".
  const plugins = useQuery(teamPluginsQuery(workspaceId, team.id)).data ?? null;

  const people = useMemo(() => teamMembers(team, (members.data ?? []) as Array<Member & { teamIds?: string[] }>), [team, members.data]);
  const folders = useMemo(() => teamProjects(state, team, projects.data ?? []), [state, team, projects.data]);
  const suggestions = useMemo(
    () =>
      teamSuggestions(
        { teamId: team.id, name: team.name, rootId: team.rootId },
        {
          comments: (home.data?.comments ?? []).filter((comment) => comment.author.userId !== me).map((comment) => ({ author: comment.author.name, title: itemTitle(comment), rootId: comment.rootId })),
          documents: (home.data?.suggestions ?? []).filter((each) => !isHiddenPath(each.path)).map((each) => ({ title: itemTitle(each), rootId: each.rootId })),
          projects: folders.map((folder) => ({ name: folder.name, rootId: folder.rootId })),
        },
      ),
    [team, home.data, folders, me],
  );

  // `#plugins` (the tree's Plugins row) scrolls to the plugins once they are drawn.
  useEffect(() => {
    if (hash !== "plugins" || !plugins) return;
    document.getElementById("plugins")?.scrollIntoView({ block: "start" });
  }, [hash, Boolean(plugins)]);

  const memberCount = plugins?.memberCount ?? (members.data ? people.length : null);
  const canUse = canUseLine(plugins?.plugins ?? []);

  return (
    <section aria-label={team.name} className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      {/* The window's top in the Otterflo app: it moves the window. */}
      <WindowDragRow />
      <div className="@container flex min-h-0 flex-1 flex-col overflow-y-auto">
        {/* The header, then the ask box in three quarters of the pane's height (as on Home), then the sections, in a 1120 column. */}
        <div className="mx-auto flex w-full max-w-[1120px] shrink-0 flex-col px-10 pt-12">
          <header className={`${PAGE_HEADER_GROUP} relative flex items-center gap-4`}>
            {/* The team's square, its own icon when set (features/icons). Clicking it, or "Change icon"
                above it on hover, opens the picker; the title keeps its place. */}
            <TeamIconPicker
              team={team}
              trigger={
                <button type="button" aria-label="Change icon" className="shrink-0 rounded-[10px] outline-none hover:opacity-90">
                  <TeamFolderSquare team={team} size={48} />
                </button>
              }
            />
            <TeamIconPicker
              team={team}
              trigger={
                <Button
                  variant="ghost"
                  size="sm"
                  className="absolute -top-8 left-0 text-muted-foreground opacity-0 transition-opacity group-hover/page-header:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100"
                >
                  Change icon
                </Button>
              }
            />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <h1 className="truncate text-[28px] leading-[34px] font-bold tracking-[-0.015em] text-foreground">{team.name}</h1>
              <p className="truncate text-[15px] leading-[22px] text-muted-foreground">
                {teamCountsLine({ members: memberCount, projects: folders.length, plugins: plugins ? plugins.plugins.length : null })}
              </p>
            </div>
            {people.length ? (
              <AvatarGroup aria-label={`${team.name}'s people`}>
                {people.slice(0, 5).map((person) => (
                  <Avatar key={person.userId} size="sm" aria-label={person.name}>
                    <AvatarFallback>{initials(person.name)}</AvatarFallback>
                  </Avatar>
                ))}
                {people.length > 5 ? <AvatarGroupCount>+{people.length - 5}</AvatarGroupCount> : null}
              </AvatarGroup>
            ) : null}
          </header>
        </div>

        <div className={cn("mx-auto flex w-full max-w-[1120px] flex-col px-10", HERO_HEIGHT)}>
          <AskHero
            placeholder={`What should ${team.name} get done?`}
            workspaceName={workspaceName}
            fixedTeam={team}
            suggestions={suggestions}
            canUse={() => canUse}
            start={{ lead: `Or start in ${team.name}`, folderId: team.rootId, teamId: team.id }}
            uploadFolderId={team.rootId}
            focusKey={ask ? "ask" : null}
          />
        </div>

        <div className="mx-auto flex w-full max-w-[1120px] shrink-0 flex-col gap-11 px-10 pb-16">
          {/* The nudges to connect your own, then the plugins (`#plugins`). */}
          <TeamspacePlugins teamId={team.id} teamName={team.name} />

          <section aria-labelledby="teamspace-projects" className="flex flex-col gap-3.5">
            <div className="flex h-6 items-center justify-between">
              <h2 id="teamspace-projects" className="text-[17px] leading-6 font-semibold text-foreground">
                Projects
              </h2>
              <button type="button" onClick={() => tasksUi.openCreateProject({ teamId: team.id })} className="text-[13px] font-medium text-primary outline-none hover:underline focus-visible:underline">
                New project
              </button>
            </div>
            {folders.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border px-4 py-5 text-[13px] text-muted-foreground">No projects in {team.name} yet. A project is a folder in its Projects folder.</p>
            ) : (
              <ul className="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
                {folders.map((folder) => (
                  <ProjectCard
                    key={folder.nodeId}
                    folder={folder}
                    onOpen={() => {
                      // The project's page (its project.md) in a tab here, shown in the tree too;
                      // a folder without one shows in the tree.
                      const page = childrenOf(state, folder.nodeId).find((child) => child.kind === "file" && child.name.toLowerCase() === "project.md");
                      if (page) actions.open(page.id);
                      else if (folder.project) opener.open({ kind: "project", project: { id: folder.project.id, name: folder.project.name }, folder: { id: folder.nodeId, name: folder.name } });
                      else opener.open({ kind: "node", node: { id: folder.nodeId, name: folder.name, kind: "folder" } });
                    }}
                  />
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </section>
  );
}

function ProjectCard({ folder, onOpen }: { folder: TeamProject; onOpen: () => void }) {
  const share = progressShare(folder.progress);
  return (
    <li className="min-w-0">
      <button type="button" onClick={onOpen} className="flex w-full min-w-0 flex-col gap-2.5 rounded-xl bg-sidebar p-4 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
        <span className="flex min-w-0 items-center gap-2">
          <ItemIcon nodeId={folder.nodeId} fallback={<HugeiconsIcon icon={FolderLibraryIcon} strokeWidth={1.6} aria-hidden className="size-4 shrink-0 text-primary" />} />
          <span className="truncate text-[15px] leading-5 font-semibold text-foreground">{folder.name}</span>
        </span>
        <span className="text-[13px] leading-[19px] text-muted-foreground">{progressLine(folder.progress)}</span>
        <span aria-hidden className="h-1 overflow-hidden rounded-full bg-border">
          <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.round(share * 100)}%` }} />
        </span>
      </button>
    </li>
  );
}

function TeamspaceSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading the teamspace" className="mx-auto flex w-full max-w-[1120px] flex-col gap-10 px-10 pt-12">
      <div className="flex items-center gap-4">
        <Skeleton className="size-13 rounded-xl" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-3 w-56" />
        </div>
      </div>
      <Skeleton className="mx-auto mt-12 h-[150px] w-full max-w-[840px] rounded-[20px]" />
    </div>
  );
}
