/*
 * Memory in the Guide (contracts/memory.md, "UI contract"; Paper 3VE6-0, 3W7W-0, 3WVW-0): under
 * each part, "What Otterflo remembers": its facts with their since, source and who said yes; Edit
 * and Forget; a person's own with Share and Make it an instruction; Past and what was forgotten
 * lately, folded; and a way to add one. The guide page imports exactly these names; the strip,
 * the suggestions and For Agents live in their own files.
 */
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { ArrowDown01Icon, ArrowRight01Icon, HugeiconsIcon, PlusSignIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useCanWrite } from "@/features/files/use-teams";
import { GuideGroup, type GuideGroupSize } from "@/features/guide/guide-group";
import { canManageWorkspace } from "@/features/settings/permissions";
import { OpenLink } from "@/shell/open-link";
import { forgottenMemoryQuery, memoryPartsQuery, memorySettingsQuery, useMemoryMutation } from "./api";
import { MemoryIcon } from "./memory-icon";
import { ForgottenRow, MemoryEditor, MemoryRow, PastRow, type RowSize } from "./memory-row";
import { pastRange, partsFor, trimFact, type GuidePlace } from "./model";
import { currentCount, forgottenOf, problemLine } from "./rows";
import type { ForgottenMemory, MemoryPart, MemoryTarget } from "./types";

export { RecentlyRemembered } from "./recently-remembered";
export { MemorySuggestionCard, useGuideMemorySuggestions } from "./suggestion-card";
export { RawPartMemory } from "./raw-part";

const EMPTY = "Nothing yet. Otterflo learns from your chats and tasks, or add something yourself.";

/** The place's memory files, and whether the person may add to it. */
function usePlace(workspaceId: string, place: GuidePlace) {
  const { workspace } = useActiveWorkspace();
  const settings = useQuery({ ...memorySettingsQuery(workspaceId), retry: false });
  const parts = useQuery({ ...memoryPartsQuery(workspaceId), retry: false });
  const teams = useQuery(teamsQuery(workspaceId));
  const canWriteRoot = useCanWrite();
  const { own, projects } = partsFor(parts.data?.parts, place);
  const team = place.scope === "team" ? teams.data?.find((item) => item.id === place.teamId) : undefined;
  const canEdit =
    own?.canEdit ?? (place.scope === "personal" ? true : place.scope === "workspace" ? canManageWorkspace(workspace.role) : team ? canWriteRoot(team.rootId) : false);
  return { settings, parts, own, projects, canEdit, off: settings.data?.enabled === false };
}

/** How many current memories a part holds (the card's folded line); null while loading. */
export function usePartMemoryCount(workspaceId: string, place: GuidePlace): number | null {
  const { parts, own, projects, off } = usePlace(workspaceId, place);
  if (off || !parts.data) return null;
  return currentCount(own, projects);
}

/** "What Otterflo remembers" under a part: the workspace's, a teamspace's (its projects after), or the person's own. */
export function PartMemory({ workspaceId, workspaceName, place, size = "section" }: { workspaceId: string; workspaceName: string; place: GuidePlace; size?: GuideGroupSize }) {
  const { parts, own, projects, canEdit, off } = usePlace(workspaceId, place);
  const forgotten = useQuery({ ...forgottenMemoryQuery(workspaceId), retry: false });
  const [adding, setAdding] = useState(false);
  // Memory off, or a server whose API doesn't answer for memory: the Guide goes on without it.
  if (off || parts.isError) return null;
  const suggestOnly = place.scope === "workspace" && !canEdit;
  const target: MemoryTarget =
    place.scope === "team" ? { scope: "team", teamId: place.teamId } : place.scope === "workspace" ? { scope: "workspace" } : { scope: "personal" };
  const count = parts.data ? currentCount(own, projects) : null;
  const card = size === "card";
  const id = place.scope === "team" ? `memory:team:${place.teamId}` : `memory:${place.scope}`;
  const rowSize: RowSize = card ? "card" : "section";
  const nothing = Boolean(parts.data) && count === 0 && (own?.pastCount ?? 0) === 0 && !adding;

  return (
    <GuideGroup
      id={id}
      size={size}
      icon={<MemoryIcon className={cn("text-muted-foreground", card && "size-3.5")} />}
      title="What Otterflo remembers"
      count={count}
      aside={
        canEdit || suggestOnly ? (
          <Button variant="ghost" size="sm" className="text-link" onClick={() => setAdding(true)}>
            <HugeiconsIcon icon={PlusSignIcon} strokeWidth={1.75} data-icon="inline-start" />
            {suggestOnly ? "Suggest" : card ? "Remember" : "Remember something"}
          </Button>
        ) : null
      }
    >
      <div className={cn("flex min-w-0 flex-col", card ? "gap-0.5 pl-5" : "gap-0.5 pl-4")}>
        {!parts.data ? (
          <div className="flex flex-col gap-2 py-1.5" aria-busy="true">
            <Skeleton className="h-3 w-64" />
            <Skeleton className="h-3 w-48" />
          </div>
        ) : null}
        {own ? <FileRows workspaceId={workspaceId} workspaceName={workspaceName} part={own} size={rowSize} forgotten={forgotten.data?.items} /> : null}
        {projects.map((project) => (
          <div key={project.path} className="flex flex-col gap-0.5 pt-1.5">
            <span className={cn("text-xs font-medium text-muted-foreground", card ? "" : "pl-2.5")}>{project.project?.name ?? "A project"}</span>
            <FileRows workspaceId={workspaceId} workspaceName={workspaceName} part={project} size={rowSize} forgotten={forgotten.data?.items} />
          </div>
        ))}
        {nothing ? <p className={cn("py-1 text-sm text-muted-foreground/60", card ? "" : "pl-2.5")}>{EMPTY}</p> : null}
        {adding ? <AddMemory workspaceId={workspaceId} target={target} suggest={suggestOnly} onDone={() => setAdding(false)} /> : null}
      </div>
    </GuideGroup>
  );
}

/** One file's current facts, its problem, then its Past and its recently forgotten, folded. */
function FileRows({
  workspaceId,
  workspaceName,
  part,
  size,
  forgotten,
}: {
  workspaceId: string;
  workspaceName: string;
  part: MemoryPart;
  size: RowSize;
  forgotten: readonly ForgottenMemory[] | undefined;
}) {
  const problem = problemLine(part.problem);
  const gone = forgottenOf(forgotten, part);
  const first = part.past[0];
  return (
    <>
      {problem ? (
        <p className={cn("text-xs text-warning", size === "section" && "pl-2.5")}>
          {problem}{" "}
          {part.nodeId ? (
            <OpenLink item={{ kind: "node", node: { id: part.nodeId, name: "MEMORY.md", kind: "file" } }} className="font-medium text-link hover:underline">
              Open it
            </OpenLink>
          ) : null}
        </p>
      ) : null}
      {part.facts.map((memory) => (
        <MemoryRow key={memory.id} workspaceId={workspaceId} workspaceName={workspaceName} memory={memory} size={size} />
      ))}
      {part.pastCount > 0 ? (
        <Folded label="Past" count={part.pastCount} preview={first ? `${trimFact(first.text)} (${pastRange(first)})` : null} size={size}>
          {part.past.map((memory) => (
            <PastRow key={memory.id} workspaceId={workspaceId} memory={memory} canEdit={part.canEdit} />
          ))}
        </Folded>
      ) : null}
      {gone.length > 0 && part.canEdit ? (
        <Folded label="Forgotten in the last 30 days" count={gone.length} size={size}>
          {gone.map((item) => (
            <ForgottenRow key={item.id} workspaceId={workspaceId} item={item} />
          ))}
        </Folded>
      ) : null}
    </>
  );
}

/** A folded list under a file: "Past · 3", with the first one's words while folded. */
function Folded({ label, count, preview, size, children }: { label: string; count: number; preview?: string | null; size: RowSize; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-w-0 flex-col">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cn("flex h-8 min-w-0 items-center gap-1.5 rounded-sm pr-2 text-left outline-none focus-visible:bg-muted", size === "section" ? "pl-1.5" : "pl-0")}
      >
        <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="shrink-0 text-[13px] font-medium text-muted-foreground">{label}</span>
        <span className="shrink-0 text-[13px] text-muted-foreground/70 tabular-nums">{count}</span>
        {!open && preview ? <span className="min-w-0 truncate text-[13px] text-muted-foreground/70">{preview}</span> : null}
      </button>
      {open ? <div className={cn("flex flex-col gap-0.5 border-l-2 border-border", size === "section" ? "ml-3 pl-2.5" : "ml-1.5 pl-2")}>{children}</div> : null}
    </div>
  );
}

/** "Add something Otterflo should remember": saved at once (a person's add is the Add), or suggested by a member to How we work. */
function AddMemory({ workspaceId, target, suggest, onDone }: { workspaceId: string; target: MemoryTarget; suggest: boolean; onDone: () => void }) {
  const add = useMemoryMutation(workspaceId, async (client, text: string): Promise<void> => {
    if (suggest) await client.suggest(workspaceId, { ...target, text });
    else await client.add(workspaceId, { ...target, text });
  });
  return (
    <div className="py-1">
      <MemoryEditor
        initial=""
        label={suggest ? "Suggest something Otterflo should remember" : "Add something Otterflo should remember"}
        saving={add.isPending}
        withChanged={false}
        onCancel={onDone}
        onSave={(text) =>
          add.mutate(text, {
            onSuccess: () => {
              onDone();
              toast.success(suggest ? "Suggested it" : "Otterflo will remember it", {
                description: suggest ? "Owners and admins add it or not." : "Agents use it from their next start.",
              });
            },
            onError: (error) => toast.error(suggest ? "Couldn't suggest it" : "Couldn't add it", { description: error.message }),
          })
        }
      />
    </div>
  );
}
