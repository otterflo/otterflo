import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { PageTitle } from "@otterflo/ui/components/page-title";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Copy01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { fileTextQuery } from "@/features/files/content";
import { teamFilePath } from "@/features/instructions/model";
import type { InstructionLayers } from "@/features/instructions/types";
import { RawPartMemory } from "@/features/memory/raw-part";
import { mapKeys, workspaceMapMarkdown } from "@/features/workspace-map/api";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { RawSkills } from "./raw-skills";
import { useNotesFile } from "./team-notes";

/**
 * The Guide as every agent gets it: the text people wrote with what Otterflo remembers next to it, the
 * list of skills, and what is in the folders.
 */
export function ForAgents({ layers, teams }: { layers: InstructionLayers | undefined; teams: readonly Team[] }) {
  const { workspace } = useActiveWorkspace();
  const map = useQuery({ queryKey: [...mapKeys.map(workspace.id), "markdown"], queryFn: () => workspaceMapMarkdown(workspace.id), staleTime: 15_000 });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(map.data ?? (await workspaceMapMarkdown(workspace.id)));
      toast.success("Copied what agents read about the folders");
    } catch {
      toast.error("Couldn't copy it");
    }
  };
  return (
    <>
      <header className="flex flex-col gap-0.5 pb-5.5">
        <PageTitle>What agents read</PageTitle>
        <p className="text-sm text-muted-foreground">
          The text itself, as every agent gets it before it starts, Otterflo's own and coding agents alike: the notes people wrote, and next to them what Otterflo remembers. A team folder's notes reach agents working in that team folder, at most their first 4,000 characters, and nobody else's agents read what's just for you. Past facts stay out unless an agent asks.
        </p>
      </header>
      <div className="flex flex-col gap-4">
        <RawPart title="How we work" source="Every agent" text={layers?.workspace.content ?? null} loading={!layers} memory={<RawPartMemory workspaceId={workspace.id} place={{ scope: "workspace" }} />} />
        {teams.map((team) => (
          <RawTeamPart key={team.id} team={team} />
        ))}
        <RawPart title="Just for you" source="Your agents only" text={layers?.personal.content ?? null} loading={!layers} memory={<RawPartMemory workspaceId={workspace.id} place={{ scope: "personal" }} />} />
        <RawSkills workspaceId={workspace.id} workspaceName={workspace.name} teams={teams} />
        <RawPart
          title={`The folders of ${workspace.name}`}
          source="What's in each folder, for every agent"
          text={map.isError ? "Can't load the folders." : (map.data ?? null)}
          loading={map.isPending}
          action={
            <Tooltip>
              <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Copy what agents read about the folders" onClick={() => void copy()} />}>
                <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.5} />
              </TooltipTrigger>
              <TooltipContent>Copy what agents read about the folders</TooltipContent>
            </Tooltip>
          }
        />
      </div>
    </>
  );
}

function RawTeamPart({ team }: { team: Team }) {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const { loaded } = useTreeState();
  const file = useNotesFile(team);
  const text = useQuery({ ...fileTextQuery(session?.storage as NonNullable<typeof session>["storage"], workspace.id, file?.id ?? "", file?.version ?? null), enabled: Boolean(session && file) });
  return (
    <RawPart
      title={team.name}
      source={teamFilePath(team.name)}
      text={file ? (text.data?.text ?? null) : ""}
      loading={!loaded || (Boolean(file) && text.isPending)}
      memory={<RawPartMemory workspaceId={workspace.id} place={{ scope: "team", teamId: team.id }} />}
    />
  );
}

/** One part: where it comes from, and its text as it is, with its MEMORY.md beside it. */
function RawPart({ title, source, text, loading, action, memory }: { title: string; source: string; text: string | null; loading?: boolean; action?: ReactNode; memory?: ReactNode }) {
  const notes = loading ? (
    <div className="flex flex-col gap-2 p-3.5" aria-busy="true">
      <Skeleton className="h-2.5 w-48 max-w-full" />
      <Skeleton className="h-2.5 w-72 max-w-full" />
    </div>
  ) : text?.trim() ? (
    <pre className="max-h-[420px] overflow-auto px-3.5 py-3 font-mono text-[12px] leading-[18px] whitespace-pre-wrap text-foreground">{text}</pre>
  ) : (
    <p className="px-3.5 py-3 text-sm text-muted-foreground">Nothing here yet.</p>
  );
  return (
    <section aria-label={title} className="flex min-w-0 flex-col overflow-clip rounded-xl border border-line-raised">
      <header className="flex min-h-10 items-center gap-2 border-b border-border bg-muted py-1.5 pr-2 pl-3.5">
        <h2 className="min-w-0 truncate text-sm font-semibold text-foreground">{title}</h2>
        <code className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{source}</code>
        {action}
      </header>
      {memory ? (
        <div className="grid min-w-0 grid-cols-1 @min-[720px]/page:grid-cols-2">
          <div className="flex min-w-0 flex-col">
            <span className="px-3.5 pt-2.5 text-xs text-muted-foreground">Notes</span>
            {notes}
          </div>
          <div className="flex min-w-0 flex-col border-t border-border @min-[720px]/page:border-t-0 @min-[720px]/page:border-l">{memory}</div>
        </div>
      ) : (
        notes
      )}
    </section>
  );
}
