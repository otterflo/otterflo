import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { HeaderButton } from "@otterflo/ui/components/page-header";
import { DetailLine, PageTitle } from "@otterflo/ui/components/page-title";
import { toast } from "@otterflo/ui/components/sonner";
import { FileTop, type Places } from "@/features/files/editor/file-bar";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { GUIDE_TAB_ID } from "@/features/files/page-tabs";
import { useCanWrite } from "@/features/files/use-teams";
import { ROLE_DRAWINGS } from "@/features/icons/drawings";
import { instructionLayersQuery } from "@/features/instructions/api";
import type { InstructionLayers } from "@/features/instructions/types";
import { memoryPartsQuery } from "@/features/memory/api";
import { Remembered, RememberedSection, useMemoryPlace } from "@/features/memory/facts";
import type { GuidePlace } from "@/features/memory/model";
import { partOf, useNamedMemory } from "@/features/memory/named";
import { canManageWorkspace } from "@/features/settings/permissions";
import { useOwnTeams, useTeamFilter } from "@/features/side-panel/team-filter";
import { ImportDialog } from "@/features/skills/import-dialog";
import { workspaceMapQuery } from "@/features/workspace-map/api";
import { countLabel } from "@/features/workspace-map/map-lines";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { aboutGuide } from "./about-guide";
import { GuideAsked } from "./asked";
import { ForAgents } from "./for-agents";
import { useGuideHistory, type GuideHistory } from "./guide-history";
import { ShownChange } from "./shown-change";
import { NewSkillLink, SkillRows, SkillsSection, skillTargetOf, useSkillPlace } from "./skills-list";
import { StoredPart } from "./stored-part";
import { Suggestions } from "./suggestions";
import { TeamBoxes } from "./team-boxes";
import { TeamNotes, useNotesFile } from "./team-notes";

/*
 * The Guide: what every agent reads before it starts, in the words people wrote it. How we work (the
 * workspace's instructions), what agents remember, the skills, each team folder's own (its `AGENTS.md`,
 * memories and skills), and what is just for the reader. It opens beside the chat as a file does. The
 * rules are contracts/agents-anywhere.md, "Instructions", contracts/memory.md and contracts/skills.md.
 *
 * `?team=` is one team folder's part of it, and `?view=agents` the text as agents get it.
 */

const WORKSPACE: GuidePlace = { scope: "workspace" };
const PERSONAL: GuidePlace = { scope: "personal" };
const GUIDE = { icon: <ColorIcon name={ROLE_DRAWINGS.memory} />, label: "Guide" };

export function GuidePage() {
  const { workspace } = useActiveWorkspace();
  const { view } = useSearch({ strict: false }) as { view?: unknown };
  const teams = useOwnTeams().data;
  const { team: chosen } = useTeamFilter({ page: at.guide() });
  const team = teams?.find(({ id }) => id === chosen?.id) ?? null;
  useOpensNamed(team?.id ?? null);
  if (view === "agents") return <AgentsView teams={teams ?? []} />;
  return team ? <TeamGuide key={team.id} team={team} /> : <WholeGuide teams={teams ?? null} />;
}

/** A link to a memory opens the part of the Guide it is in. One that isn't there says so, and not why: it may be in a folder this person can't open. */
function useOpensNamed(teamId: string | null) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const named = useNamedMemory();
  const parts = useQuery({ ...memoryPartsQuery(workspace.id), enabled: named !== null, retry: false });
  const part = partOf(parts.data?.parts, named);
  const isMissing = named !== null && part === null && parts.isSuccess && !parts.isFetching;
  const place = part ? (part.team?.id ?? null) : undefined;
  useEffect(() => {
    if (place === undefined || place === teamId) return;
    void navigate({ ...at.guide(), search: { team: place ?? undefined } as never, hash: `memory-${named}`, replace: true });
    // Only as a memory is named: from there on the reader goes where they like.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [named, place]);
  useEffect(() => {
    if (isMissing) toast("This memory isn't here", { description: "Someone had agents forget it, or it's in a folder you can't open." });
  }, [named, isMissing]);
}

/** The page under its own top row, as a file is: 604 of text beside a chat, and no wider than a file's page. */
function GuideFrame({ team = null, places, history, menu, children }: { team?: Team | null; places: Places; history?: GuideHistory; menu?: ReactNode; children: ReactNode }) {
  return (
    <GuideAsked about={aboutGuide(team)} folderId={team?.rootId}>
      <ShortcutScope className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <FileTop
          id={GUIDE_TAB_ID}
          places={places}
          actions={
            <>
              {history?.clock}
              {menu}
            </>
          }
        />
        <div className="@container/page flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
          <div className="mx-auto flex w-full max-w-[816px] flex-col px-12 pt-5 pb-16 @max-[600px]/page:px-5">{children}</div>
        </div>
      </ShortcutScope>
    </GuideAsked>
  );
}

/** ···: what isn't needed every day. */
function GuideMenu({ place, canWrite, isForAgents = false }: { place: GuidePlace; canWrite: boolean; isForAgents?: boolean }) {
  const navigate = useNavigate();
  const [importing, setImporting] = useState(false);
  const skills = useSkillPlace(place);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<HeaderButton label="More" />} />
        <DropdownMenuContent align="end" className="w-auto min-w-52">
          <DropdownMenuGroup>
            {isForAgents ? (
              <DropdownMenuItem onClick={() => void navigate(at.guide())}>For Humans</DropdownMenuItem>
            ) : (
              <DropdownMenuItem onClick={() => void navigate({ ...at.guide(), search: { view: "agents" } as never })}>For Agents</DropdownMenuItem>
            )}
            {canWrite && skills.isOn ? <DropdownMenuItem onClick={() => setImporting(true)}>Upload or import a skill…</DropdownMenuItem> : null}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <ImportDialog open={importing} onOpenChange={setImporting} target={skillTargetOf(place)} way="upload" />
    </>
  );
}

function WholeGuide({ teams }: { teams: readonly Team[] | null }) {
  const { workspace } = useActiveWorkspace();
  const layers = useQuery(instructionLayersQuery(workspace.id));
  const filter = useTeamFilter({ page: at.guide() });
  const history = useGuideHistory({ place: null, layers: layers.data });
  const canManage = canManageWorkspace(workspace.role);
  // A member has no skills to upload for everyone, but has their own.
  const menu = <GuideMenu place={canManage ? WORKSPACE : PERSONAL} canWrite />;
  return (
    <GuideFrame places={[GUIDE]} history={history} menu={menu}>
      {history.change ? (
        <ShownChange key={history.change.key} change={history.change} onBack={history.onBack} onWentBack={history.showNewest} canEdit={({ of }) => of === "personal" || canManage} />
      ) : (
        <>
          <header className="flex flex-col gap-0.5 pb-5.5">
            <PageTitle>Guide to {workspace.name}</PageTitle>
            <p className="text-sm text-muted-foreground">What every agent here reads before it starts.</p>
          </header>
          {layers.isError ? (
            <div className="flex items-center gap-3 text-sm text-muted-foreground">
              Can't load the Guide.
              <Button variant="outline" onClick={() => void layers.refetch()}>
                Try again
              </Button>
            </div>
          ) : (
            <WholeParts layers={layers.data} teams={teams} canManage={canManage} filter={filter} />
          )}
        </>
      )}
    </GuideFrame>
  );
}

function WholeParts({ layers, teams, canManage, filter }: { layers: InstructionLayers | undefined; teams: readonly Team[] | null; canManage: boolean; filter: ReturnType<typeof useTeamFilter> }) {
  return (
    <>
      <Suggestions />
      <StoredPart scope="workspace" layer={layers?.workspace} canEdit={canManage} />
      <RememberedSection place={WORKSPACE} />
      <SkillsSection place={WORKSPACE} canWrite={canManage} />
      <TeamBoxes teams={teams} filter={filter} />
      <StoredPart scope="personal" layer={layers?.personal} canEdit more={<NewSkillLink place={PERSONAL} />}>
        <Own />
      </StoredPart>
    </>
  );
}

/** Under the reader's own text: what agents remember about them, and the skills only they have. */
function Own() {
  const memory = useMemoryPlace(PERSONAL);
  const skills = useSkillPlace(PERSONAL);
  return (
    <>
      {memory.isOn ? <Remembered own={memory.own} projects={memory.projects} /> : null}
      {skills.own.length > 0 ? <SkillRows own={skills.own} /> : null}
    </>
  );
}

/** A team folder's own notes, memories and skills, for the agents that work there. */
function TeamGuide({ team }: { team: Team }) {
  const { workspace } = useActiveWorkspace();
  const { link } = useTeamFilter({ page: at.guide() });
  const navigate = useNavigate();
  const canWrite = useCanWrite()(team.rootId);
  const file = useNotesFile(team);
  const place: GuidePlace = { scope: "team", teamId: team.id };
  const history = useGuideHistory({ place, notes: file });
  const folder = useQuery(workspaceMapQuery(workspace.id)).data?.folder.children?.find((each) => each.team?.id === team.id);
  const icon = <TeamFolderSquare team={team} />;
  return (
    <GuideFrame
      team={team}
      places={[
        { ...GUIDE, onClick: () => void navigate(link(null)) },
        { icon, label: team.name },
      ]}
      history={history}
      menu={<GuideMenu place={place} canWrite={canWrite} />}
    >
      {history.change ? (
        <ShownChange key={history.change.key} change={history.change} onBack={history.onBack} onWentBack={history.showNewest} notes={file} canEdit={() => canWrite} />
      ) : (
        <>
          <header className="flex flex-col gap-1 pb-5.5">
            <PageTitle icon={<TeamFolderSquare team={team} size={28} />}>{team.name}</PageTitle>
            <DetailLine>
              <span>What agents read when they work here</span>
              {folder ? <span>{countLabel(folder)}</span> : null}
              {canWrite ? null : <span>Read only for you</span>}
            </DetailLine>
          </header>
          <TeamNotes team={team} file={file} />
          <RememberedSection place={place} />
          <SkillsSection place={place} canWrite={canWrite} />
        </>
      )}
    </GuideFrame>
  );
}

function AgentsView({ teams }: { teams: readonly Team[] }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const layers = useQuery(instructionLayersQuery(workspace.id));
  const canManage = canManageWorkspace(workspace.role);
  return (
    <GuideFrame
      places={[{ ...GUIDE, onClick: () => void navigate(at.guide()) }, { label: "For Agents" }]}
      menu={<GuideMenu place={canManage ? WORKSPACE : PERSONAL} canWrite isForAgents />}
    >
      {layers.isError ? (
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          Can't load the Guide.
          <Button variant="outline" onClick={() => void layers.refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <ForAgents layers={layers.data} teams={teams} />
      )}
    </GuideFrame>
  );
}
