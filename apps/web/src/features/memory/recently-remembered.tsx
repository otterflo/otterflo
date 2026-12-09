import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { cn } from "@otterflo/ui/lib/utils";
import { isApiError } from "@/lib/http/errors";
import { recentMemoryQuery, useMemoryMutation } from "./api";
import { MemoryIcon } from "./memory-icon";
import { MemoryEditor, SourceChip, useForget } from "./memory-row";
import { recentRows, wasLine } from "./model";
import { PlaceChip } from "./place-chip";
import { agoShort } from "./rows";
import type { RecentMemory } from "./types";

/*
 * Recently remembered (contracts/memory.md, "For Humans"; Paper 3XKH-0): what Otterflo saved on
 * its own in the last 7 days, in files the person can open, newest first, 5 then "Show all".
 * Each row: where, the fact (and what it replaced), its source, when, and Undo, Edit and Keep.
 * Keep confirms it, and the row leaves the list. Nothing shows when nothing was saved this week.
 */
export function RecentlyRemembered({ workspaceId }: { workspaceId: string }) {
  const recent = useQuery({ ...recentMemoryQuery(workspaceId), retry: false, refetchInterval: 60_000 });
  const [all, setAll] = useState(false);
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  // Suggestions under Ask first wait in "Suggested by Otterflo" above, not here.
  const items = (recent.data?.items ?? []).filter((item) => item.action !== "suggested" && !kept.has(item.memory.id));
  if (items.length === 0) return null;
  const { shown, more } = recentRows(items, all ? items.length : 5);
  return (
    <section aria-label="Recently remembered" className="-mb-3 flex flex-col gap-0.75 rounded-xl bg-sidebar p-1.5">
      <div className="flex items-center gap-2.25 px-2.5 pt-1.75 pb-1.5">
        <MemoryIcon className="text-foreground" strokeWidth={1.6} />
        <h2 className="text-sm font-semibold text-foreground">Recently remembered</h2>
        <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">Saved automatically. Undo or edit anything.</span>
        {more > 0 || all ? (
          <Button variant="ghost" size="sm" className="text-link" onClick={() => setAll(!all)}>
            {all ? "Show less" : `Show all · ${items.length}`}
          </Button>
        ) : null}
      </div>
      {shown.map((item) => (
        <RecentRow key={item.memory.id} workspaceId={workspaceId} item={item} onKept={() => setKept((previous) => new Set(previous).add(item.memory.id))} />
      ))}
    </section>
  );
}

function RecentRow({ workspaceId, item, onKept }: { workspaceId: string; item: RecentMemory; onKept: () => void }) {
  const { memory } = item;
  const [editing, setEditing] = useState(false);
  const forget = useForget(workspaceId);
  const keep = useMemoryMutation(workspaceId, (client, _: void) => client.keep(workspaceId, memory.id));
  const edit = useMemoryMutation(workspaceId, (client, input: { text: string; changed: boolean }) => client.edit(workspaceId, memory.id, input));
  const was = item.action === "replaced" ? wasLine(memory.text, item.replacedText) : null;

  if (editing) {
    return (
      <div className="rounded-md bg-background">
        <MemoryEditor
          initial={memory.text}
          saving={edit.isPending}
          onCancel={() => setEditing(false)}
          onSave={(text, changed) =>
            edit.mutate(
              { text, changed },
              {
                onSuccess: () => {
                  setEditing(false);
                  toast.success("Saved the new words");
                },
                onError: (error) => toast.error(isApiError(error, "conflict") ? "It changed while you edited" : "Couldn't save it", { description: error.message }),
              },
            )
          }
        />
      </div>
    );
  }

  return (
    <div className="group/recent flex min-h-10 shrink-0 items-center gap-3 rounded-md bg-background py-1 pr-2 pl-2.5">
      <div className="flex w-29.5 shrink-0">
        <PlaceChip where={memory} />
      </div>
      <span className="min-w-0 flex-1 text-sm text-foreground">
        {memory.text}
        {was ? <span className="text-muted-foreground"> ({was})</span> : null}
      </span>
      <SourceChip memory={memory} />
      <span className="w-14 shrink-0 text-[13px] text-muted-foreground">{agoShort(item.savedAt)}</span>
      <div className={cn("flex w-[136px] shrink-0 items-center justify-end gap-0.5 opacity-0 transition-opacity group-hover/recent:opacity-100 group-focus-within/recent:opacity-100")}>
        {memory.canUndo ? (
          <Button variant="ghost" size="sm" className="h-6 px-1.75 text-[13px]" onClick={() => void forget(memory)}>
            Undo
          </Button>
        ) : null}
        {memory.canEdit ? (
          <Button variant="ghost" size="sm" className="h-6 px-1.75 text-[13px]" onClick={() => setEditing(true)}>
            Edit
          </Button>
        ) : null}
        {memory.canEdit ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-1.75 text-[13px]"
            loading={keep.isPending}
            onClick={() =>
              keep.mutate(undefined, {
                onSuccess: () => {
                  onKept();
                  toast.success("Kept it", { description: "You confirmed it, so agents trust it more." });
                },
                onError: (error) => toast.error("Couldn't keep it", { description: error.message }),
              })
            }
          >
            Keep
          </Button>
        ) : null}
      </div>
    </div>
  );
}
