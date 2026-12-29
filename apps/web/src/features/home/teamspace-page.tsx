import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useRouterState } from "@tanstack/react-router";
import { useMemo, type ReactNode } from "react";
import { HeaderTime } from "@otterflo/ui/components/page-header";
import { PageBody } from "@otterflo/ui/components/page-body";
import { PageTitle } from "@otterflo/ui/components/page-title";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { useChatBeside } from "@/features/chats/beside/use-chat-beside";
import { useNow } from "@/features/chats/use-now";
import { MissingPage } from "@/features/empty/missing-page";
import { missingName } from "@/features/empty/missing-name";
import { FileTop, type Places } from "@/features/files/editor/file-bar";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { chatsAtWork } from "@/features/files/home/at-work";
import { changedRows, type ChatsAtWork } from "@/features/files/home/changed";
import { ChangedSection } from "@/features/files/home/changed-section";
import type { PreviewSource } from "@/features/files/home/home-previews";
import { homeQuery, useHomeUpdates, type HomeWithRepos } from "@/features/files/home/home-query";
import { placesOf } from "@/features/files/home/place";
import { useHomeLinks } from "@/features/files/home/use-home-links";
import { teamspaceTabId } from "@/features/files/page-tabs";
import { useTeamsByRoot } from "@/features/files/use-teams";
import { TeamIconPicker } from "@/features/icons";
import { teamPluginsQuery } from "@/features/plugins/api";
import { TeamspacePlugins } from "@/features/plugins/teamspace-plugins";
import { runningQuery } from "@/features/runs/api";
import { useOwnTeams } from "@/features/side-panel/team-filter";
import { projectsQuery } from "@/features/tasks/queries";
import { membersQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { authorInWords } from "@/lib/storage/authors";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { atTime, pageTime } from "@/lib/time";
import { TeamApps } from "./team-apps";
import { TeamAsk } from "./team-ask";
import { TeamMenu } from "./team-menu";
import { TeamPeople } from "./team-people";
import { TeamProjects } from "./team-projects";
import { newestIn, rowsOfTeam } from "./team-rows";
import { teamProjects } from "./teamspaces";

/*
 * A team folder's page, `/w/{ws}/teamspaces/{name}-{id}`, open in Files so the chat stays beside it: its
 * name and people, a row for each app that has something of it, its projects, and what changed in it since
 * the person was here last. `#plugins` is the part with its plugins, which the tree's Plugins row opens too.
 */

const NO_CHATS: ChatsAtWork = {};
const nothing = () => {};

export function TeamspacePage({ teamId }: { teamId: string }) {
  const teams = useOwnTeams();
  const { teamspace } = useParams({ strict: false }) as { teamspace?: string };
  const hash = useRouterState({ select: (router) => router.location.hash });
  const team = teams.data?.find(({ id }) => id === teamId);
  if (team) return hash === "plugins" ? <PluginsPart team={team} /> : <TeamView key={team.id} team={team} />;
  return (
    <>
      <FileTop id={teamspaceTabId(teamId)} places={[]} />
      {teams.isPending ? <PageSkeleton /> : <MissingPage name={missingName(teamspace ?? "")} />}
    </>
  );
}

function TeamFrame({ team, places, actions, children }: { team: Team; places: Places; actions?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={team.name} className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <FileTop id={teamspaceTabId(team.id)} places={places} actions={actions} />
      <PageBody>{children}</PageBody>
    </section>
  );
}

function TeamView({ team }: { team: Team }) {
  const { workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const { chat } = useChatBeside();
  const projects = useQuery({ ...projectsQuery(workspace.id), retry: false, staleTime: 60_000 });
  const home = useQuery(homeQuery(workspace.id));
  useHomeUpdates(workspace.id);
  const plugins = useQuery(teamPluginsQuery(workspace.id, team.id));
  const own = useMemo(() => teamProjects(tree, team, projects.data ?? []), [tree, team, projects.data]);
  return (
    <TeamFrame
      team={team}
      places={[{ icon: <TeamFolderSquare team={team} />, label: team.name }]}
      actions={
        <>
          <LastChange team={team} />
          <TeamMenu team={team} canAddPlugins={plugins.data?.canManage ?? false} />
        </>
      }
    >
      <header className="flex min-w-0 items-center gap-3.5">
        <Tooltip>
          <TeamIconPicker
            team={team}
            trigger={
              <TooltipTrigger
                render={
                  <button type="button" aria-label="Change icon" className="-m-1 shrink-0 self-start rounded-[10px] p-1 outline-none hover:bg-accent focus-visible:bg-accent data-popup-open:bg-accent">
                    <TeamFolderSquare team={team} size={40} />
                  </button>
                }
              />
            }
          />
          <TooltipContent side="bottom">Change icon</TooltipContent>
        </Tooltip>
        <PageTitle className="flex-1 justify-between" actions={<TeamPeople team={team} />}>
          {team.name}
        </PageTitle>
      </header>
      {chat === null ? <TeamAsk team={team} home={home.data} projects={own} /> : null}
      <div className="pt-[18px]">
        <TeamApps team={team} plugins={plugins.isPending ? undefined : (plugins.data ?? null)} />
      </div>
      <div className="-mx-1 flex flex-col">
        <TeamProjects team={team} projects={own} />
        <Changed team={team} home={home.data} failed={home.isError && !home.data} onRetry={() => void home.refetch()} />
      </div>
    </TeamFrame>
  );
}

/** When something in the folder changed last. It opens History with this folder's changes. */
function LastChange({ team }: { team: Team }) {
  const { me } = useActiveWorkspace();
  const tree = useTreeState();
  const navigate = useNavigate();
  const now = new Date(useNow(60_000));
  const newest = useMemo(() => newestIn(tree.nodes.values(), team.rootId), [tree, team.rootId]);
  if (!newest) return null;
  const label = `Changed by ${authorInWords(newest.updatedBy, me.user.id)} ${atTime(newest.updatedAt, now)}`;
  return <HeaderTime time={pageTime(newest.updatedAt, now)} label={label} aria-label={`History. ${label}`} onClick={() => void navigate({ ...at.history(), search: { team: team.id } as never })} />;
}

function Changed({ team, home, failed, onRetry }: { team: Team; home: HomeWithRepos | undefined; failed: boolean; onRetry: () => void }) {
  const { workspace, me } = useActiveWorkspace();
  const tree = useTreeState();
  const session = useWorkspaceStorage();
  const { byRoot } = useTeamsByRoot();
  const members = useQuery(membersQuery(workspace.id)).data;
  const chats = useQuery({ ...runningQuery(workspace.id), select: chatsAtWork }).data ?? NO_CHATS;
  // Only Home says that the person saw what changed.
  const link = useHomeLinks(nothing);
  const now = useNow(60_000);
  const places = useMemo(() => placesOf(tree, byRoot), [tree, byRoot]);
  const pictures = useMemo(() => new Map((members ?? []).flatMap(({ userId, image }) => (image ? [[userId, image] as const] : []))), [members]);
  const source: PreviewSource = useMemo(() => ({ storage: session?.storage ?? null, workspaceId: workspace.id, state: tree }), [session, workspace.id, tree]);
  const rows = useMemo(() => (home && tree.loaded ? rowsOfTeam(changedRows(home, tree, me.user.id), places, team.id) : null), [home, tree, me.user.id, places, team.id]);
  return (
    <ChangedSection
      rows={rows}
      since={home?.since ?? null}
      older={home?.more ?? false}
      failed={failed}
      onRetry={onRetry}
      me={me.user.id}
      now={new Date(now)}
      source={source}
      places={places}
      pictures={pictures}
      chats={chats}
      link={link}
      teamId={team.id}
    />
  );
}

function PluginsPart({ team }: { team: Team }) {
  const navigate = useNavigate();
  return (
    <TeamFrame team={team} places={[{ icon: <TeamFolderSquare team={team} />, label: team.name, onClick: () => void navigate(at.teamspace(team)) }, { label: "Plugins" }]}>
      <div className="flex flex-col gap-7">
        <TeamspacePlugins teamId={team.id} teamName={team.name} />
      </div>
    </TeamFrame>
  );
}

function PageSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading the team folder" className="mx-auto flex w-full max-w-[856px] items-center gap-3.5 px-12 pt-5">
      <Skeleton className="size-10 rounded-xl" />
      <Skeleton className="h-6 w-48" />
    </div>
  );
}
