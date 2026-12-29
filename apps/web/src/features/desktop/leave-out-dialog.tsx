import { useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { OtterAppIcon } from "@otterflo/ui/components/otter-app-icon";
import { CloudOffIcon, HugeiconsIcon, RefreshIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { FolderIcon, TeamFolderSquare } from "@/features/files/file-icon";
import type { IconTeam } from "@/features/icons/team-look";
import type { FolderRow } from "./bridge";
import { canTrash, leaveOutNeighbors, uploadFirst } from "./folder";
import { Done, FinderFolder } from "./folder-glyphs";
import { formatBytes } from "./format";

/**
 * D27: "Leave Marketing out on this computer?" A picture of the team folder leaving the folder here
 * while it stays in Otterflo, then what happens: its changes upload first, its files here stay
 * (or go to the Trash, only when ticked, never with a repo inside), and nothing changes in
 * Otterflo.
 */
export function LeaveOutDialog({
  row,
  rows,
  displayPath,
  teamOf,
  trash: trashName = "Trash",
  onCancel,
  onLeave,
}: {
  /** The team folder to leave out, or null when closed. */
  row: FolderRow | null;
  rows: readonly FolderRow[];
  displayPath: string;
  /** The workspace's team behind a row, for its icon. */
  teamOf: (row: FolderRow) => IconTeam | undefined;
  /** The computer's trash: "Trash", or Windows' "Recycle Bin". */
  trash?: string;
  onCancel: () => void;
  onLeave: (row: FolderRow, trash: boolean) => void;
}) {
  const [trash, setTrash] = useState(false);
  const offerTrash = row ? canTrash(row, rows) : false;
  const neighbors = row ? leaveOutNeighbors(rows, row.path) : [];
  return (
    <AlertDialog
      open={row !== null}
      onOpenChange={(open) => {
        if (!open) {
          setTrash(false);
          onCancel();
        }
      }}
    >
      <AlertDialogContent className="data-[size=default]:sm:max-w-[460px]">
        <AlertDialogHeader className="items-center">
          <AlertDialogMedia>
            <HugeiconsIcon icon={CloudOffIcon} strokeWidth={1.5} />
          </AlertDialogMedia>
          <AlertDialogTitle className="wrap-anywhere">Leave {row?.name} out on this computer?</AlertDialogTitle>
        </AlertDialogHeader>
        <div className="flex flex-col gap-3.5">
          <div aria-hidden className="flex items-center justify-center gap-3.5 rounded-lg border border-line-raised bg-muted px-4 py-3.5">
            <div className="flex w-[150px] shrink-0 flex-col gap-1.5">
              <span className="mb-0.5 flex h-5 items-center gap-1.5">
                <FinderFolder size={16} />
                <span className="truncate text-2xs">{displayPath}</span>
              </span>
              {neighbors.map(({ row: team, leaving }) => (
                <Chip key={team.path} team={teamOf(team)} name={team.name} state={leaving ? "gone" : "plain"} />
              ))}
            </div>
            <svg width="40" height="12" viewBox="0 0 40 12" className="shrink-0">
              <path d="M2 6H36M32 2L36 6L32 10" fill="none" className="stroke-line-number" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <div className="flex w-[150px] shrink-0 flex-col gap-1.5">
              <span className="mb-0.5 flex h-5 items-center gap-1.5">
                <OtterAppIcon size={20} />
                <span className="text-2xs font-medium">In Otterflo</span>
              </span>
              {neighbors.map(({ row: team, leaving }) => (
                <Chip key={team.path} team={teamOf(team)} name={team.name} state={leaving ? "kept" : "plain"} />
              ))}
            </div>
          </div>
          <ul className="flex flex-col gap-2.5">
            {row && row.pending > 0 ? (
              <Fact icon={<HugeiconsIcon icon={RefreshIcon} strokeWidth={2} className="size-[18px] text-link" />} title={uploadFirst(row.pending)}>
                Then {row.name} stops syncing here
              </Fact>
            ) : null}
            {trash ? (
              <Fact icon={<FolderIcon className="size-[18px]" />} title={`Its files here go to the ${trashName}`}>
                Once its changes have uploaded
              </Fact>
            ) : (
              <Fact icon={<FolderIcon className="size-[18px]" />} title="Its files here stay as they are">
                Nothing new comes down, nothing goes up
              </Fact>
            )}
            <Fact icon={<Done className="size-[18px]" />} title="Nothing changes in Otterflo">
              Add it back anytime to catch up
            </Fact>
          </ul>
          {offerTrash ? (
            <label className="flex items-center gap-2 border-t border-border pt-3">
              <Checkbox checked={trash} onCheckedChange={(checked) => setTrash(checked === true)} />
              <span className="text-sm">Also move its files here to the {trashName}</span>
              {row?.bytes !== null && row?.bytes !== undefined ? <span className="text-xs text-muted-foreground">· {formatBytes(row.bytes)}</span> : null}
            </label>
          ) : null}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            shortcut="mod+enter"
            onClick={() => {
              if (row) onLeave(row, offerTrash && trash);
              setTrash(false);
            }}
          >
            Leave out
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** A team folder in D27's picture: as it is, gone from this computer, or kept in Otterflo. */
function Chip({ team, name, state }: { team: IconTeam | undefined; name: string; state: "plain" | "gone" | "kept" }) {
  return (
    <span
      className={cn(
        "flex h-6 shrink-0 items-center gap-1.5 rounded-sm px-1.5",
        state === "gone" ? "border border-dashed border-border-focus" : "border border-line-raised bg-card",
      )}
    >
      <TeamFolderSquare team={team} className={cn(state === "gone" && "opacity-40")} />
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-xs",
          state === "gone" && "text-muted-foreground line-through decoration-1",
        )}
      >
        {name}
      </span>
      {state === "kept" ? <Done /> : null}
    </span>
  );
}

/** One thing that happens, with its icon (D21, D27). */
export function Fact({ icon, title, children }: { icon: ReactNode; title: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2.5">
      <span aria-hidden className="flex size-[18px] shrink-0 items-center justify-center">
        {icon}
      </span>
      <span className="flex flex-col">
        <span className="text-sm font-semibold">{title}</span>
        <span className="text-xs text-muted-foreground">{children}</span>
      </span>
    </li>
  );
}
