import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Input } from "@otterflo/ui/components/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, ArrowDown01Icon, HugeiconsIcon, Search01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { DesignIcon } from "@/features/files/file-icon";
import { at } from "@/lib/links";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { DesignCover } from "@/features/files/home/home-previews";
import { childrenOf, getNode, type TreeState } from "@/lib/tree/tree-state";
import { isMyFilesRoot } from "@/features/files/my-files";
import { EmptyState, PageHeader } from "@/features/tasks/task-bits";
import { timeAgo } from "@/features/tasks/format";
import { useDesignKinds, type DesignKindRef } from "../kinds/design-kind";
import type { PictureSource } from "../kinds/preview-picture";
import { isKindId, KIND_IDS, kindBasics } from "../kinds/registry";
import { NewDesignHost } from "../new-design/new-design-dialog";
import { openNewDesign, type NewDesignKind } from "../new-design/store";
import { DESIGNS_FILTERS, filterByKind, kindCounts, setDesignsFilter, useDesignsFilter, type DesignsFilter } from "./kind-filter";
import { filterDesigns, listDesigns, type DesignEntry } from "./list";
import { projectFolderOf } from "./panel-groups";

/**
 * Design: every design the person can open, newest change first, as cards that fill the width.
 * Tabs above them pick a kind (All, UI & graphics, PCB, CAD, each with its count). A card shows
 * the design's first artboard, or a CAD model's or circuit board's preview.png (its mark until it
 * has one), and opens it in Design
 * (./design-page.tsx); New design makes one in Private, its menu a CAD model or a PCB.
 */
export function DesignsPage() {
  const state = useTreeState();
  const [query, setQuery] = useState("");
  const filter = useDesignsFilter();
  const designs = useMemo(() => listDesigns(state), [state]);
  const kinds = useDesignKinds(useMemo(() => designs.map((design) => design.node.id), [designs]));
  const counts = useMemo(() => kindCounts(designs, kinds), [designs, kinds]);
  const shown = useMemo(() => filterByKind(filterDesigns(designs, query), kinds, filter), [designs, query, kinds, filter]);
  const myFiles = useMemo(() => childrenOf(state, null).find(isMyFilesRoot) ?? null, [state]);
  const newDesign = myFiles ? (kind: NewDesignKind = "ui") => openNewDesign(myFiles.id, kind) : undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <PageHeader actions={newDesign ? <NewDesignSplit onNew={newDesign} /> : null}>
        <h1 className="text-sm font-semibold">Designs</h1>
        {designs.length ? <span className="text-xs text-muted-foreground tabular-nums">{designs.length}</span> : null}
      </PageHeader>
      {!state.loaded ? null : designs.length === 0 ? (
        <EmptyState
          icon={<DesignIcon tone="plain" className="size-[18px]" />}
          title="No designs yet"
          note="Designs from your team folders and private files appear here."
          action={newDesign ? <Button size="sm" onClick={() => newDesign()}>New design</Button> : undefined}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 pt-6 pb-10">
          <div className="flex flex-wrap items-center gap-3">
            <KindTabs filter={filter} counts={counts} onPick={setDesignsFilter} />
            <div className="relative w-full max-w-72">
              <HugeiconsIcon icon={Search01Icon} strokeWidth={1.5} aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a design" aria-label="Find a design" className="pl-8" />
            </div>
          </div>
          {shown.length ? (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))] gap-x-5 gap-y-6">
              {shown.map((design) => (
                <li key={design.node.id}>
                  <DesignCard design={design} kind={kinds.get(design.node.id) ?? null} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-10 text-center text-xs text-muted-foreground">
              {query.trim() ? `No designs match “${query.trim()}”.` : `No ${EMPTY_NAMES[filter]} yet.`}
            </p>
          )}
        </div>
      )}
      <NewDesignHost />
    </div>
  );
}

/** All, UI & graphics, PCB, CAD, each with its count; the one on in the tint (same weight). */
export function KindTabs({ filter, counts, onPick }: { filter: DesignsFilter; counts: Record<DesignsFilter, number>; onPick: (filter: DesignsFilter) => void }) {
  return (
    <div role="toolbar" aria-label="Kinds" className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5">
      {DESIGNS_FILTERS.map((each) => {
        const on = filter === each.id;
        return (
          <Button
            key={each.id}
            variant="ghost"
            size="sm"
            aria-pressed={on}
            onClick={() => onPick(each.id)}
            className={cn("text-muted-foreground hover:text-foreground", on && "bg-tint text-tint-foreground hover:bg-tint hover:text-tint-foreground aria-pressed:bg-tint")}
          >
            {each.label}
            <span className={cn("tabular-nums", on ? "text-tint-foreground" : "text-muted-foreground")}>{counts[each.id]}</span>
          </Button>
        );
      })}
    </div>
  );
}

const EMPTY_NAMES = { all: "designs", ui: "UI designs", pcb: "PCB designs", cad: "CAD models" } as const;

/** + New design, and its menu: Design, CAD model, PCB. The main part makes a design of artboards, as before. */
export function NewDesignSplit({ onNew }: { onNew: (kind?: NewDesignKind) => void }) {
  return (
    <div className="flex items-center">
      <Button size="sm" onClick={() => onNew()} className="rounded-r-none">
        <HugeiconsIcon icon={Add01Icon} strokeWidth={2} aria-hidden data-icon="inline-start" />
        New design
      </Button>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger
            render={<DropdownMenuTrigger render={<Button size="icon-sm" aria-label="New design of another kind" className="rounded-l-none border-l border-l-primary-foreground/25" />} />}
          >
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} />
          </TooltipTrigger>
          <TooltipContent>New CAD model or PCB</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem onClick={() => onNew("ui")}>
            <DesignIcon tone="plain" />
            Design
          </DropdownMenuItem>
          {KIND_IDS.map((id) => (
            <DropdownMenuItem key={id} onClick={() => onNew(id)}>
              <HugeiconsIcon icon={kindBasics(id).icon} strokeWidth={1.5} aria-hidden />
              {kindBasics(id).label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** Where a design is, in a word: its project's name, else its folder's. */
export function placeOf(state: TreeState, design: DesignEntry): string {
  const project = projectFolderOf(state, design.node);
  if (project) return project.name;
  const parent = design.node.parentId ? getNode(state, design.node.parentId) : undefined;
  return parent?.name ?? design.folderPath.split("/").filter(Boolean).at(-1) ?? "";
}

/** "PCB · Field sensor v2", "UI · Holiday drop": the kind, then where it is. */
export function kindLine(kind: DesignKindRef | null, place: string): string {
  const label = !kind ? null : kind.id === "ui" ? "UI" : isKindId(kind.id) ? kindBasics(kind.id).short : null;
  return [label, place].filter(Boolean).join(" · ");
}

/** "12 min ago", "yesterday", "Dec 11": after "Edited". */
const editedWhen = (iso: string) => {
  const when = timeAgo(iso);
  return when === "Yesterday" ? "yesterday" : when;
};

export function DesignCard({ design, kind, source }: { design: DesignEntry; kind: DesignKindRef | null; source?: PictureSource }) {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const tree = useTreeState();
  // Where the cover reads from: the workspace's storage and tree (a gallery passes its own).
  const reading = source ?? { storage: session?.storage ?? null, workspaceId: workspace.id, state: tree };
  const placeholder = (
    <span className="m-auto flex items-center justify-center">
      <DesignIcon tone="plain" strokeScale={1} className="size-9" />
    </span>
  );
  const mark = kind && isKindId(kind.id) ? (
    // A CAD model or a circuit board: its mark on the gray while its picture loads, or until it has one.
    <span className="m-auto flex items-center justify-center">
      <HugeiconsIcon icon={kindBasics(kind.id).icon} strokeWidth={1.25} aria-hidden className="size-10 text-file-design" />
    </span>
  ) : null;
  const fallback = mark ?? placeholder;
  return (
    <Link
      {...at.design(design.node)}
      className="group flex min-w-0 flex-col gap-3 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-offset-4 focus-visible:ring-offset-background"
    >
      {/* Its first artboard, drawn as Home's cards and a task's Designs draw it, or a CAD model's or circuit board's preview.png; the mark while it loads or has none. */}
      <span className="flex aspect-[16/10] overflow-hidden rounded-xl border border-border bg-sidebar text-tint-foreground transition-colors group-hover:border-ring/40">
        {reading.storage ? <DesignCover storage={reading.storage} workspaceId={reading.workspaceId} state={reading.state} folderId={design.node.id} fallback={fallback} /> : fallback}
      </span>
      <span className="flex min-w-0 flex-col gap-1 px-0.5">
        <span className="truncate text-sm font-medium text-foreground group-hover:text-link">{design.stem}</span>
        <span title={design.folderPath} className="truncate text-xs text-muted-foreground">
          {kindLine(kind, placeOf(reading.state, design))}
        </span>
        <span className="truncate text-xs text-muted-foreground">Edited {editedWhen(design.updatedAt)}</span>
      </span>
    </Link>
  );
}
