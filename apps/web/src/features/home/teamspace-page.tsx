import { useQuery } from "@tanstack/react-query";
import { useParams, useRouterState, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo } from "react";
import { Avatar, AvatarFallback, AvatarGroup, AvatarGroupCount } from "@otterflo/ui/components/avatar";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { cn } from "@otterflo/ui/lib/utils";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { FolderLibraryIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { membersQuery, teamsQuery } from "@/lib/api/queries";
import type { Member, Team } from "@/lib/api/types";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
import { idFromSlug } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { useOpenItem } from "@/shell/use-open-item";
import { filesHomeQuery } from "@/features/files/home/api";
import { isHiddenPath } from "@/features/files/home/group";
import { pluginsQuery } from "@/features/plugins/api";
import { projectsQuery } from "@/features/tasks/queries";
import { tasksUi } from "@/features/tasks/tasks-ui";
import { teamIconFor } from "@/lib/teams/team-icons";
import { Placeholder } from "@/routes/placeholder";
import type { AskSearch } from "./ask";
import { AskHero, HERO_HEIGHT } from "./hero";
import { PluginCards, PluginNudges } from "./plugin-cards";
import { teamSuggestions } from "./suggestions";
import { canUseLine, derivedTeamPlugins, teamPluginsQuery } from "./team-plugins";
import { progressLine, progressShare, teamProjects, type TeamProject } from "./teamspaces";
import { documentTitle } from "./words";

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
  const hash = useRouterState({ select: (router) => router.location.hash });
  const members = useQuery(membersQuery(workspaceId));
  const projects = useQuery({ ...projectsQuery(workspaceId), retry: false, staleTime: 60_000 });
  const home = useQuery({ ...filesHomeQuery(workspaceId), refetchInterval: false });
  const teamPlugins = useQuery(teamPluginsQuery(workspaceId, team.id));
  // A server without teamspace plugins: the shared accounts the plugin list says the team may use.
  const fallback = useQuery({ ...pluginsQuery(workspaceId), enabled: teamPlugins.isSuccess && teamPlugins.data === null });
  const plugins = teamPlugins.data ?? (fallback.data ? derivedTeamPlugins(fallback.data, team.id) : null);

  const people = useMemo(() => teamMembers(team, (members.data ?? []) as Array<Member & { teamIds?: string[] }>), [team, members.data]);
  const folders = useMemo(() => teamProjects(state, team, projects.data ?? []), [state, team, projects.data]);
  const suggestions = useMemo(
    () =>
      teamSuggestions(
        { teamId: team.id, name: team.name, rootId: team.rootId },
        {
          comments: (home.data?.comments ?? []).filter((comment) => comment.author.userId !== me).map((comment) => ({ author: comment.author.name, title: documentTitle(comment.name, null), rootId: comment.rootId })),
          documents: (home.data?.suggestions ?? []).filter((each) => !isHiddenPath(each.path)).map((each) => ({ title: documentTitle(each.name, null), rootId: each.rootId })),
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
    <section aria-label={team.name} className="@container flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-background">
      {/* The header, then the ask box in three quarters of the pane's height (as on Home), then the sections, in a 1120 column. */}
      <div className="mx-auto flex w-full max-w-[1120px] shrink-0 flex-col px-10 pt-12">
        <header className="flex items-center gap-4">
          <TeamSquare color={team.color} icon={teamIconFor(team)} size={32} label={team.name} className="size-13 rounded-xl [&_svg]:size-7" />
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
        {plugins?.nudges.length ? <PluginNudges workspaceId={workspaceId} nudges={plugins.nudges} teamName={team.name} /> : null}

        <PluginCards workspaceId={workspaceId} teamId={team.id} teamName={team.name} data={plugins} teamMembers={memberCount} loading={teamPlugins.isPending} />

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
                  onOpen={() =>
                    folder.project
                      ? opener.open({ kind: "project", project: { id: folder.project.id, name: folder.project.name }, folder: { id: folder.nodeId, name: folder.name } })
                      : opener.open({ kind: "node", node: { id: folder.nodeId, name: folder.name, kind: "folder" } })
                  }
                />
              ))}
            </ul>
          )}
        </section>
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
          <HugeiconsIcon icon={FolderLibraryIcon} strokeWidth={1.6} aria-hidden className="size-4 shrink-0 text-primary" />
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
