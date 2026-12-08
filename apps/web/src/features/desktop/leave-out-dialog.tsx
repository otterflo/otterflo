import { useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { CloudOffIcon, Folder01Icon, HugeiconsIcon, RefreshIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { FolderRow } from "./bridge";
import { canTrash, leaveOutNeighbors, uploadFirst } from "./folder";
import { Done, FinderFolder } from "./folder-glyphs";
import { formatBytes } from "./format";

/** A team folder's square: its color and icon, from the workspace's teams. */
export type TeamLook = (row: FolderRow) => { color: string | null | undefined; icon: IconSvgElement };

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
  teamLook,
  trash: trashName = "Trash",
  onCancel,
  onLeave,
}: {
  /** The team folder to leave out, or null when closed. */
  row: FolderRow | null;
  rows: readonly FolderRow[];
  displayPath: string;
  teamLook: TeamLook;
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
      <AlertDialogContent className="gap-0 p-0 data-[size=default]:sm:max-w-[460px]">
        <div className="flex items-center gap-2.5 px-5 pt-[18px] pb-1.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
            <HugeiconsIcon icon={CloudOffIcon} strokeWidth={1.75} aria-hidden className="size-4" />
          </span>
          <AlertDialogTitle className="text-[16px] leading-[22px] tracking-normal">Leave {row?.name} out on this computer?</AlertDialogTitle>
        </div>
        <div className="flex flex-col gap-3.5 px-5 pt-3 pb-[18px]">
          <div aria-hidden className="flex items-center justify-center gap-3.5 rounded-lg border border-border bg-sidebar px-4 py-3.5">
            <div className="flex w-[150px] shrink-0 flex-col gap-1.5">
              <span className="flex items-center gap-1.5 pb-0.5">
                <FinderFolder size={16} />
                <span className="truncate font-mono text-[11px] leading-[14px]">{displayPath}</span>
              </span>
              {neighbors.map(({ row: team, leaving }) => (
                <Chip key={team.path} look={teamLook(team)} name={team.name} state={leaving ? "gone" : "plain"} />
              ))}
            </div>
            <svg width="40" height="12" viewBox="0 0 40 12" className="shrink-0">
              <path d="M2 6H36M32 2L36 6L32 10" fill="none" className="stroke-border-focus" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <div className="flex w-[150px] shrink-0 flex-col gap-1.5">
              <span className="flex items-center gap-1.5 pb-0.5">
                <OtterMark size={20} />
                <span className="text-[11px] leading-[14px] font-medium">In Otterflo</span>
              </span>
              {neighbors.map(({ row: team, leaving }) => (
                <Chip key={team.path} look={teamLook(team)} name={team.name} state={leaving ? "kept" : "plain"} />
              ))}
            </div>
          </div>
          <ul className="flex flex-col gap-2.5">
            {row && row.pending > 0 ? (
              <Fact icon={<HugeiconsIcon icon={RefreshIcon} strokeWidth={2} className="size-[18px] text-primary" />} title={uploadFirst(row.pending)}>
                Then {row.name} stops syncing here
              </Fact>
            ) : null}
            {trash ? (
              <Fact icon={<HugeiconsIcon icon={Folder01Icon} strokeWidth={1.75} className="size-[18px] text-muted-foreground" />} title={`Its files here go to the ${trashName}`}>
                Once its changes have uploaded
              </Fact>
            ) : (
              <Fact icon={<HugeiconsIcon icon={Folder01Icon} strokeWidth={1.75} className="size-[18px] text-muted-foreground" />} title="Its files here stay as they are">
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
              <span className="text-[13px] leading-[18px]">Also move its files here to the {trashName}</span>
              {row?.bytes !== null && row?.bytes !== undefined ? <span className="text-xs text-muted-foreground">· {formatBytes(row.bytes)}</span> : null}
            </label>
          ) : null}
        </div>
        <AlertDialogFooter className="mx-0 mb-0">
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
function Chip({ look, name, state }: { look: ReturnType<TeamLook>; name: string; state: "plain" | "gone" | "kept" }) {
  return (
    <span
      className={cn(
        "flex h-6 shrink-0 items-center gap-1.5 rounded-sm px-1.5",
        state === "gone" ? "border border-dashed border-border-focus" : "border border-border bg-background",
        state === "kept" && "border-primary/25 bg-tint",
      )}
    >
      <TeamSquare color={look.color} icon={look.icon} size={16} className={cn(state === "gone" && "opacity-40")} />
      <span
        className={cn(
          "truncate text-xs",
          state === "gone" && "text-muted-foreground line-through decoration-1",
          state === "kept" && "font-medium text-primary",
        )}
      >
        {name}
      </span>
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
        <span className="text-[13px] leading-[18px] font-semibold">{title}</span>
        <span className="text-xs text-muted-foreground">{children}</span>
      </span>
    </li>
  );
}
