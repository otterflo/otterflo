import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import { HeaderButton } from "@otterflo/ui/components/page-header";
import { toast } from "@otterflo/ui/components/sonner";
import { AiChat02Icon, Delete02Icon, HugeiconsIcon, PencilEdit02Icon, RefreshIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { NEW_CHAT_KEY, PageKey, useInNewChat } from "@/features/tools/new-chat-key";
import { RenameDialog } from "@/features/tools/rename-dialog";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useDeleteSource, useTestSource, useUpdateSource, type Source } from "./api";
import { isQueryable, sourceNameProblem } from "./connect";
import { queryErrorText } from "./errors";
import { maskingDraft } from "./masking-draft";

const icon = (of: IconSvgElement) => <HugeiconsIcon icon={of} strokeWidth={1.5} aria-hidden />;

/** Checks a database's connection now, and says in a toast what came of it. */
export function useCheckNow(source: Source): { check: () => void; checking: boolean } {
  const { workspace } = useActiveWorkspace();
  const test = useTestSource(workspace.id);
  return {
    checking: test.isPending,
    check: () =>
      test.mutate(source.id, {
        onSuccess: ({ check }) => {
          if (isQueryable(check.status)) toast.success(`${source.name} answers`, { description: check.status === "warning" ? (check.warnings[0] ?? undefined) : undefined });
          else toast.error(`${source.name} can’t be used`, { description: check.message ?? check.problems[0] ?? undefined });
        },
        onError: (error) => toast.error(`Couldn’t check ${source.name}`, { description: queryErrorText(error) }),
      }),
  };
}

/** Everything else that can be done with a database. */
export function SourceMenu({ source, manage }: { source: Source; manage: boolean }) {
  const { workspace } = useActiveWorkspace();
  const platform = useKbdPlatform();
  const update = useUpdateSource(workspace.id);
  const { check, checking } = useCheckNow(source);
  const [open, setOpen] = useState<"rename" | "remove" | null>(null);
  const inNewChat = useInNewChat(`Use the ${source.name} database to `);
  const usable = isQueryable(source.status);
  if (!usable && !manage) return null;
  return (
    <>
      {usable ? <PageKey keys={NEW_CHAT_KEY} onPress={inNewChat} /> : null}
      <DropdownMenu>
        <DropdownMenuTrigger render={<HeaderButton label="More" />} />
        <DropdownMenuContent align="end" className="min-w-52">
          {usable ? (
            <DropdownMenuItem onClick={inNewChat}>
              {icon(AiChat02Icon)}
              Use in a new chat
              <DropdownMenuShortcut>{formatShortcut(NEW_CHAT_KEY, platform)}</DropdownMenuShortcut>
            </DropdownMenuItem>
          ) : null}
          {manage ? (
            <>
              <DropdownMenuItem disabled={checking} onClick={check}>
                {icon(RefreshIcon)}
                Check again
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setOpen("rename")}>
                {icon(PencilEdit02Icon)}
                Rename
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setOpen("remove")}>
                {icon(Delete02Icon)}
                Remove
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <RenameDialog
        open={open === "rename"}
        onClose={() => setOpen(null)}
        title="Rename this database"
        name={source.name}
        maxLength={80}
        problem={sourceNameProblem}
        onRename={(name) => update.mutateAsync({ sourceId: source.id, name })}
      />
      <RemoveDialog source={source} open={open === "remove"} onClose={() => setOpen(null)} />
    </>
  );
}

function RemoveDialog({ source, open, onClose }: { source: Source; open: boolean; onClose: () => void }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const remove = useDeleteSource(workspace.id);
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {source.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            People and agents stop seeing it at once, and its audiences and column rules are deleted. The database itself isn’t touched.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button
            variant="destructive"
            shortcut="mod+backspace"
            loading={remove.isPending}
            onClick={() =>
              remove.mutate(source.id, {
                onSuccess: () => {
                  maskingDraft.discard(source.id);
                  toast.success(`Removed ${source.name}`);
                  void navigate(at.plugins());
                },
                onError: (error) => toast.error(`Couldn’t remove ${source.name}`, { description: queryErrorText(error) }),
              })
            }
          >
            Remove
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
