import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { Add01Icon, HugeiconsIcon, Search01Icon } from "@otterflo/ui/lib/icons";
import { DesignIcon } from "@/features/files/file-icon";
import { at } from "@/lib/links";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { DesignCover } from "@/features/files/home/home-previews";
import { childrenOf } from "@/lib/tree/tree-state";
import { isMyFilesRoot } from "@/features/files/my-files";
import { EmptyState, PageHeader } from "@/features/tasks/task-bits";
import { timeAgo } from "@/features/tasks/format";
import { NewDesignHost } from "../new-design/new-design-dialog";
import { openNewDesign } from "../new-design/store";
import { filterDesigns, listDesigns, type DesignEntry } from "./list";

/**
 * Design: every design the person can open, newest change first, as cards that fill the width.
 * A card shows the design's first artboard and opens it in Design (./design-page.tsx); New design
 * makes one in Private.
 */
export function DesignsPage() {
  const state = useTreeState();
  const [query, setQuery] = useState("");
  const designs = useMemo(() => listDesigns(state), [state]);
  const shown = useMemo(() => filterDesigns(designs, query), [designs, query]);
  const myFiles = useMemo(() => childrenOf(state, null).find(isMyFilesRoot) ?? null, [state]);
  const newDesign = myFiles ? () => openNewDesign(myFiles.id) : undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <PageHeader
        actions={
          newDesign ? (
            <Button size="sm" onClick={newDesign}>
              <HugeiconsIcon icon={Add01Icon} strokeWidth={2} aria-hidden data-icon="inline-start" />
              New design
            </Button>
          ) : null
        }
      >
        <h1 className="text-sm font-semibold">Designs</h1>
        {designs.length ? <span className="text-xs text-muted-foreground tabular-nums">{designs.length}</span> : null}
      </PageHeader>
      {!state.loaded ? null : designs.length === 0 ? (
        <EmptyState
          icon={<DesignIcon tone="plain" className="size-[18px]" />}
          title="No designs yet"
          note="Designs you and your teamspaces make show up here."
          action={newDesign ? <Button size="sm" onClick={newDesign}>New design</Button> : undefined}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pt-4 pb-10">
          <div className="relative w-full max-w-72">
            <HugeiconsIcon icon={Search01Icon} strokeWidth={1.5} aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a design" aria-label="Find a design" className="pl-8" />
          </div>
          {shown.length ? (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
              {shown.map((design) => (
                <li key={design.node.id}>
                  <DesignCard design={design} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-10 text-center text-xs text-muted-foreground">No designs match “{query.trim()}”.</p>
          )}
        </div>
      )}
      <NewDesignHost />
    </div>
  );
}

function DesignCard({ design }: { design: DesignEntry }) {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const state = useTreeState();
  const placeholder = (
    <span className="m-auto flex items-center justify-center">
      <DesignIcon tone="plain" strokeScale={1} className="size-9" />
    </span>
  );
  return (
    <Link
      {...at.design(design.node)}
      className="group flex flex-col overflow-hidden rounded-lg border border-border bg-card outline-none transition-colors hover:border-ring/40 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
    >
      {/* Its first artboard, drawn as Home's cards and a task's Designs draw it; the palette while it loads or has none. */}
      <span className="flex aspect-[16/10] overflow-hidden bg-tint/60 text-tint-foreground transition-colors group-hover:bg-tint">
        {session ? <DesignCover storage={session.storage} workspaceId={workspace.id} state={state} folderId={design.node.id} fallback={placeholder} /> : placeholder}
      </span>
      <span className="flex flex-col gap-0.5 px-3 py-2.5">
        <span className="truncate text-sm font-medium text-foreground">{design.stem}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span className="truncate">{design.folderPath}</span>
          <span aria-hidden>·</span>
          <span className="shrink-0">{timeAgo(design.updatedAt)}</span>
        </span>
      </span>
    </Link>
  );
}
