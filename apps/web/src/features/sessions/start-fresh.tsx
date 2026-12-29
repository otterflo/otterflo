import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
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
 * Start fresh, in the chat's and the task's menu, and its confirmation: what stays (the chat, saved
 * files, branch and commits) and what is cleared (installed tools, unsaved scratch work, open
 * programs). For when an agent is stuck on old setup; rarely needed.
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

/** What stays and what is cleared, side by side; under each other where the window is narrow. */
export function StartFreshPanels({ kind }: { kind: "chat" | "task" }) {
  const copy = startFreshCopy(kind);
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-3.5">
      <Panel title={copy.staysTitle} icons={STAYS} lines={copy.stays} />
      <Panel title={copy.clearedTitle} icons={CLEARED} lines={copy.cleared} />
    </div>
  );
}

function Panel({ title, icons, lines }: { title: string; icons: IconSvgElement[]; lines: readonly string[] }) {
  const id = useId();
  return (
    <div className="flex flex-[1_1_152px] flex-col gap-1.5">
      <span id={id} className="text-[12px] leading-4 text-muted-foreground">
        {title}
      </span>
      <ul aria-labelledby={id} className="flex flex-col gap-1.5">
        {lines.map((line, index) => (
          <li key={line} className="flex items-start gap-2 text-sm text-foreground">
            <HugeiconsIcon icon={icons[index]!} strokeWidth={1.5} aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            {line}
          </li>
        ))}
      </ul>
    </div>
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
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{copy.title}</AlertDialogTitle>
          <AlertDialogDescription>{copy.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <StartFreshPanels kind={target.kind} />
        <AlertDialogFooter>
          <AlertDialogCancel>{copy.cancel}</AlertDialogCancel>
          {/* AlertDialogAction doesn't close the dialog: the mutation does, once it answers. */}
          <AlertDialogAction loading={startFresh.isPending} onClick={() => startFresh.mutate()}>
            {copy.confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
