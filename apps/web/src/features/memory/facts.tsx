import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { FoldRow } from "@otterflo/ui/components/fold-row";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { PlusSignIcon } from "@otterflo/ui/lib/icons";
import { useNow } from "@/features/chats/use-now";
import { useCanWrite } from "@/features/files/use-teams";
import { GuideSection, Nothing, SectionAction, useRows } from "@/features/guide/guide-section";
import { canManageWorkspace } from "@/features/settings/permissions";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { OpenLink } from "@/shell/open-link";
import { forgottenMemoryQuery, memoryPartsQuery, memorySettingsQuery } from "./api";
import { MemoryDialog, type MemoryDialogState } from "./memory-dialog";
import { ForgottenRow, MemoryRow, PastRow } from "./memory-row";
import { partsFor, type GuidePlace } from "./model";
import { useNamedMemory } from "./named";
import { forgottenOf, newestFirst, problemLine } from "./rows";
import type { MemoryPart } from "./types";

/*
 * What agents remember in one place of the Guide: the workspace's facts, a team folder's with its
 * projects', or a person's own. The newest two show, and the rest on demand; behind those what isn't
 * true anymore and what someone had agents forget.
 */

const EMPTY = "Nothing yet. Otterflo learns from your chats and tasks, or add something yourself.";

/** A place's memory files, and whether this person may add to it. `isOn` is false where memory is off, and on a server without it. */
export function useMemoryPlace(place: GuidePlace) {
  const { workspace } = useActiveWorkspace();
  const settings = useQuery({ ...memorySettingsQuery(workspace.id), retry: false });
  const parts = useQuery({ ...memoryPartsQuery(workspace.id), retry: false });
  const teams = useQuery(teamsQuery(workspace.id)).data;
  const canWrite = useCanWrite();
  const { own, projects } = partsFor(parts.data?.parts, place);
  const team = place.scope === "team" ? teams?.find((item) => item.id === place.teamId) : undefined;
  const mayAdd = place.scope === "personal" || (place.scope === "workspace" ? canManageWorkspace(workspace.role) : Boolean(team && canWrite(team.rootId)));
  return { isOn: settings.data?.enabled !== false && !parts.isError, loaded: parts.data !== undefined, own, projects, canEdit: own?.canEdit ?? mayAdd };
}

/** "What agents remember", with Add, or Suggest where the owners and admins answer. */
export function RememberedSection({ place }: { place: GuidePlace }) {
  const { workspace } = useActiveWorkspace();
  const { isOn, loaded, own, projects, canEdit } = useMemoryPlace(place);
  const [dialog, setDialog] = useState<MemoryDialogState>(null);
  if (!isOn) return null;
  const isSuggesting = place.scope === "workspace" && !canEdit;
  const isEmpty = loaded && [own, ...projects].every((part) => !part || (part.facts.length === 0 && part.pastCount === 0));
  return (
    <GuideSection
      title="What agents remember"
      ends={isEmpty ? "words" : "rows"}
      action={
        canEdit || isSuggesting ? (
          <SectionAction icon={PlusSignIcon} onClick={() => setDialog({ kind: "add", place })}>
            {isSuggesting ? "Suggest" : "Add"}
          </SectionAction>
        ) : null
      }
    >
      {!loaded ? <FactSkeletons /> : null}
      {isEmpty ? <Nothing>{EMPTY}</Nothing> : null}
      <Remembered own={own} projects={projects} />
      <MemoryDialog workspaceId={workspace.id} state={dialog} onClose={() => setDialog(null)} />
    </GuideSection>
  );
}

/** A place's facts, then its projects' under their names. */
export function Remembered({ own, projects }: { own: MemoryPart | null; projects: readonly MemoryPart[] }) {
  const { workspace } = useActiveWorkspace();
  const [dialog, setDialog] = useState<MemoryDialogState>(null);
  return (
    <>
      {own ? <FileFacts part={own} onEdit={setDialog} /> : null}
      {projects.map((project) => (
        <div key={project.path} className="flex flex-col pt-2">
          <h3 className="pt-1.5 pb-0.5 text-xs font-medium text-muted-foreground">{project.project?.name ?? "A project"}</h3>
          <FileFacts part={project} onEdit={setDialog} />
        </div>
      ))}
      <MemoryDialog workspaceId={workspace.id} state={dialog} onClose={() => setDialog(null)} />
    </>
  );
}

/** One file's facts, what is wrong with it, then what is out of the way. */
function FileFacts({ part, onEdit }: { part: MemoryPart; onEdit: (state: MemoryDialogState) => void }) {
  const { workspace } = useActiveWorkspace();
  const forgotten = useQuery({ ...forgottenMemoryQuery(workspace.id), retry: false });
  const now = new Date(useNow(60_000));
  const named = useNamedMemory();
  const facts = newestFirst(part.facts);
  const rows = useRows(facts, { id: named, at: facts.findIndex((memory) => memory.id === named) });
  const [open, setOpen] = useState<"past" | "forgotten" | null>(null);

  const problem = problemLine(part.problem);
  const gone = part.canEdit ? forgottenOf(forgotten.data?.items, part) : [];
  const isNamedPast = part.past.some((memory) => memory.id === named);
  // Behind the last row, or here at once where there is nothing to open.
  const hasMore = isNamedPast || (rows.isWhole && (rows.isOpen || rows.more === null));
  return (
    <>
      {problem ? (
        <p className="pb-1 text-xs text-muted-foreground">
          {problem}{" "}
          {part.nodeId ? (
            <OpenLink item={{ kind: "node", node: { id: part.nodeId, name: "MEMORY.md", kind: "file" } }} className="text-link hover:underline">
              Open it
            </OpenLink>
          ) : null}
        </p>
      ) : null}
      <div ref={rows.list} className="flex flex-col">
        {rows.shown.map((memory) => (
          <MemoryRow key={memory.id} workspaceId={workspace.id} workspaceName={workspace.name} memory={memory} now={now} onEdit={() => onEdit({ kind: "edit", memory })} />
        ))}
      </div>
      {hasMore && part.pastCount > 0 ? (
        <>
          <FoldRow label="Past" count={part.pastCount} open={open === "past" || isNamedPast} onToggle={() => setOpen(open === "past" ? null : "past")} className="-ml-1.5 h-10" />
          {open === "past" || isNamedPast ? part.past.map((memory) => <PastRow key={memory.id} workspaceId={workspace.id} memory={memory} canEdit={part.canEdit} />) : null}
        </>
      ) : null}
      {hasMore && gone.length > 0 ? (
        <>
          <FoldRow label="Forgotten in the last 30 days" count={gone.length} open={open === "forgotten"} onToggle={() => setOpen(open === "forgotten" ? null : "forgotten")} className="-ml-1.5 h-10" />
          {open === "forgotten" ? gone.map((item) => <ForgottenRow key={item.id} workspaceId={workspace.id} item={item} />) : null}
        </>
      ) : null}
      {rows.more}
    </>
  );
}

function FactSkeletons() {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex flex-col">
      {["w-72", "w-56"].map((width) => (
        <div key={width} className="flex h-11 items-center justify-between border-b border-line-subtle">
          <Skeleton className={`h-2.5 ${width}`} />
          <Skeleton className="h-2.5 w-16" />
        </div>
      ))}
    </div>
  );
}
