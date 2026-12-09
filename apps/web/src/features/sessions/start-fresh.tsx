import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { DropdownMenuItem } from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { type SessionTarget, sessionKeys, sessionsApi } from "./api";
import {
  BranchOutlineIcon,
  ChatOutlineIcon,
  FolderOutlineIcon,
  ProgramsOutlineIcon,
  ScratchOutlineIcon,
  StartFreshIcon,
  ToolsOutlineIcon,
} from "./session-icons";
import { startFreshCopy, startFreshFailure } from "./session-state";

/*
 * W118: Start fresh, in the chat's and the task's menu, and its confirmation: what stays (the
 * chat, saved files, branch and commits) and what is cleared (installed tools, unsaved scratch
 * work, open programs). For when an agent is stuck on old setup; rarely needed.
 */

/** The menu item's icon and two lines. */
export function StartFreshLabel({ kind }: { kind: "chat" | "task" }) {
  const copy = startFreshCopy(kind);
  return (
    <>
      {/* The 16px icon and the title on the menu's own grid, level with one-line items; the note under the title. */}
      <HugeiconsIcon icon={StartFreshIcon} strokeWidth={1.5} className="mt-0.5 size-4 self-start" />
      <span className="flex min-w-0 flex-col gap-px">
        <span className="text-sm leading-5 text-foreground">{copy.item}</span>
        <span className="text-xs leading-4 whitespace-nowrap text-muted-foreground">{copy.itemNote}</span>
      </span>
    </>
  );
}

/** Start fresh in a dropdown menu, after a separator: it opens the confirmation. */
export function StartFreshMenuItem({ kind, onSelect }: { kind: "chat" | "task"; onSelect: () => void }) {
  return (
    <DropdownMenuItem onClick={onSelect} className="h-auto py-1">
      <StartFreshLabel kind={kind} />
    </DropdownMenuItem>
  );
}

const STAYS: IconSvgElement[] = [ChatOutlineIcon, FolderOutlineIcon, BranchOutlineIcon];
const CLEARED: IconSvgElement[] = [ToolsOutlineIcon, ScratchOutlineIcon, ProgramsOutlineIcon];

/** What stays and what is cleared, side by side: green for what stays, gray for what goes. */
export function StartFreshPanels({ kind }: { kind: "chat" | "task" }) {
  const copy = startFreshCopy(kind);
  return (
    <div className="flex gap-2.5">
      <div className="flex flex-1 basis-0 flex-col gap-1.75 rounded-md border border-[#DCFCE7] bg-[#F0FDF4] p-2.5 dark:border-success/20 dark:bg-success/10">
        <span className="text-xs leading-4 font-semibold text-success">{copy.staysTitle}</span>
        {copy.stays.map((label, index) => (
          <PanelLine key={label} icon={STAYS[index]!} label={label} iconClassName="text-foreground" />
        ))}
      </div>
      <div className="flex flex-1 basis-0 flex-col gap-1.75 rounded-md border border-border bg-muted p-2.5">
        <span className="text-xs leading-4 font-semibold text-muted-foreground">{copy.clearedTitle}</span>
        {copy.cleared.map((label, index) => (
          <PanelLine key={label} icon={CLEARED[index]!} label={label} iconClassName="text-muted-foreground" />
        ))}
      </div>
    </div>
  );
}

function PanelLine({ icon, label, iconClassName }: { icon: IconSvgElement; label: string; iconClassName: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className={`size-[13px] shrink-0 ${iconClassName}`} />
      <span className="text-xs leading-4 text-foreground">{label}</span>
    </span>
  );
}

/**
 * The confirmation. Start fresh ends the person's session there; the marker goes until the next
 * message. A run still going (`409`) is said in a toast, and the dialog closes.
 */
export function StartFreshDialog({
  target,
  open,
  onOpenChange,
}: {
  target: SessionTarget;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const copy = startFreshCopy(target.kind);
  const startFresh = useMutation({
    mutationFn: () => sessionsApi.startFresh(target),
    onSuccess: () => {
      queryClient.setQueryData(sessionKeys.of(target), null);
      onOpenChange(false);
    },
    onError: (error) => {
      const failure = startFreshFailure(error);
      toast.error(failure.title, { description: failure.description });
      onOpenChange(false);
    },
  });
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="gap-3.5 p-4.5 data-[size=default]:sm:max-w-95">
        <AlertDialogHeader>
          <AlertDialogTitle>{copy.title}</AlertDialogTitle>
          <AlertDialogDescription>{copy.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <StartFreshPanels kind={target.kind} />
        <div className="flex items-center justify-end gap-2">
          {/* No key chips (W118); Esc still closes it. */}
          <AlertDialogCancel shortcut="">{copy.cancel}</AlertDialogCancel>
          {/* AlertDialogAction doesn't close the dialog: the mutation does, once it answers. */}
          <AlertDialogAction
            loading={startFresh.isPending}
            onClick={() => startFresh.mutate()}
            className="bg-foreground text-background hover:bg-foreground/85 focus-visible:bg-foreground/85"
          >
            {copy.confirm}
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
