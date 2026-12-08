import { useEffect } from "react";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Alert02Icon, FileBlockIcon, HugeiconsIcon, LockIcon } from "@otterflo/ui/lib/icons";
import { isStringArray, readStored, writeStored } from "@/lib/local-storage";
import type { DesktopDrive, FolderRow } from "./bridge";
import { useDesktopAgents } from "./agents-card";
import { localPath } from "./platform";
import { baseName, cantSyncLine, cantSyncOf, readOnlyOf, untoldKeptAside, type CantSyncRow } from "./agents-model";

/*
 * D18b's additions (contracts/agents-anywhere.md, "Read only on the computer", "Locking and
 * restoring"): a team folder the person can only view says "Read only for you"; what stays on
 * this computer because of it shows under it as "Can't sync" rows, with Show in (the file
 * manager); a changed file kept beside Otterflo's version is told once; and when something keeps
 * changing a file Otterflo writes for agents, the page says so.
 */

/** "Read only for you", beside a team folder's name. */
export function ReadOnlyTag({ row }: { row: FolderRow }) {
  if (row.kind !== "team" || !readOnlyOf(row)) return null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            tabIndex={0}
            className="flex h-[18px] shrink-0 items-center gap-1 rounded-[4px] bg-muted px-1.5 text-[11px] font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        }
      >
        <HugeiconsIcon icon={LockIcon} strokeWidth={2} aria-hidden className="size-[11px]" />
        Read only for you
      </TooltipTrigger>
      <TooltipContent className="h-auto max-w-72 py-1.5 whitespace-normal">
        You can open {row.name}’s files but not change them, so they’re read only on this computer too. Ask an owner or admin for access to change them.
      </TooltipContent>
    </Tooltip>
  );
}

/** A team folder's "Can't sync" rows, under its row in D18b's table. */
export function CantSyncRows({
  row,
  root,
  onReveal,
  revealLabel = "Show in Finder",
}: {
  row: FolderRow;
  root: string | null;
  onReveal: (path: string) => void;
  /** "Show in Finder", "Show in File Explorer", "Show in Files". */
  revealLabel?: string;
}) {
  const rows = row.kind === "team" ? cantSyncOf(row) : [];
  if (rows.length === 0) return null;
  return (
    <>
      {rows.map((item) => (
        <div
          role="row"
          key={item.path}
          className="flex min-h-[38px] shrink-0 items-center gap-3 border-b border-border bg-warning/[0.04] py-1.5 pr-4 last:rounded-b-xl last:border-b-0"
          style={{ paddingLeft: 16 + (row.depth + 1) * 24 }}
        >
          <span role="cell" className="flex min-w-0 grow items-center gap-2">
            <HugeiconsIcon icon={FileBlockIcon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-warning" />
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-[13px] leading-[18px]">{baseName(item.path)}</span>
              <span className="text-xs text-muted-foreground">{cantSyncLine(item)}</span>
            </span>
          </span>
          <span role="cell" className="flex shrink-0 items-center">
            {root ? (
              <Button variant="outline" size="sm" className="h-[22px] rounded-[5px] bg-background px-2 text-xs font-medium" onClick={() => onReveal(localPath(root, item.path))}>
                {revealLabel}
              </Button>
            ) : null}
          </span>
        </div>
      ))}
    </>
  );
}

/** "Something keeps changing AGENTS.md on this computer.", from the Agents card's data. */
export function AgentFilesProblem({ drive }: { drive: DesktopDrive }) {
  const view = useDesktopAgents(drive.workspace.id, drive.userId);
  const problem = view.data?.problem;
  if (!problem) return null;
  return (
    <div role="alert" className="flex items-center gap-2.5 rounded-xl border border-warning/30 bg-warning/[0.06] px-4 py-3">
      <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-4 shrink-0 text-warning" />
      <div className="flex min-w-0 grow flex-col gap-0.5">
        <span className="text-[13px] leading-[18px] font-medium">{problem}</span>
        <span className="text-xs text-muted-foreground">
          Otterflo writes AGENTS.md, CLAUDE.md and the agents’ files here, read only, and puts them back when they change. It stopped putting this one back until
          its next update, so an app or a script on this computer may be changing it.
        </span>
      </div>
    </div>
  );
}

const TOLD_KEY = "otterflo.desktop.kept-aside-told";

/** The app's notification, once per kept file: "Finance is read only for you, so your change to budget.xlsx stayed on this computer as …". */
export function useKeptAsideToasts(rows: readonly FolderRow[] | undefined) {
  useEffect(() => {
    if (!rows) return;
    const all: CantSyncRow[] = rows.flatMap((row) => (row.kind === "team" ? cantSyncOf(row) : []));
    const told = new Set(readStored(TOLD_KEY, [] as string[], isStringArray));
    const fresh = untoldKeptAside(all, told);
    if (fresh.length === 0) return;
    for (const item of fresh) {
      toast(item.message.endsWith(".") ? item.message : `${item.message}.`, { icon: <HugeiconsIcon icon={LockIcon} strokeWidth={2} className="size-4 text-muted-foreground" /> });
      told.add(item.path);
    }
    // The last 200 are enough to tell each once.
    writeStored(TOLD_KEY, [...told].slice(-200));
  }, [rows]);
}
