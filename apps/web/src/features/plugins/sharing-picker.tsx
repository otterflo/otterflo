import { useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { IconSlot } from "@otterflo/ui/components/icon-slot";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, LockIcon, UserMultipleIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { pluginsApi, useChangeOwner, useSaveAccount } from "./api";
import { ownerChangeLines, sharingState, teamWords, usedByWords, type ChangeLine } from "./sharing";
import { everyTeamEntry, toggleEntry, USED_BY_MENU, UsedByField, UsedByItems, useUsedByChoices, whoIcon } from "./used-by";
import type { Account, OwnerChoice, UsedByEntry } from "./types";

/*
 * "Used by everyone ⌄", at the right of an account's name: who can use it, and the menu that changes it.
 * Its team folders are ticked in place. Taking it for oneself, or sharing one's own, can stop routines, so
 * that asks in a window that says what stops. Its name and its rules stay either way.
 */

/** Who can use an account. Only the words where this person can change nothing about that. */
export function UsedByPicker({ account }: { account: Account }) {
  const { workspace, me } = useActiveWorkspace();
  const { choices, teamOf, teams } = useUsedByChoices(workspace.id);
  const save = useSaveAccount(workspace.id, account.id);
  const [moving, setMoving] = useState<OwnerChoice | null>(null);
  if (!teams) return <Skeleton className="h-8 w-36 rounded-[7px]" />;

  const shared = account.owner.kind === "workspace";
  const usedBy = account.usedBy ?? [];
  const words = usedByWords(account, teams, me.user.id);
  const icon = whoIcon(words, teamOf);

  const state = sharingState(account, { userId: me.user.id, role: workspace.role });
  const picks = shared && account.canManage;
  const keeps = shared && Boolean(state?.canKeep);
  const shares = !shared && Boolean(state?.canShare);
  if (!picks && !keeps && !shares) {
    return (
      <span className="flex min-w-0 items-center gap-[7px] text-sm text-muted-foreground">
        <IconSlot icon={icon} size={14} />
        <span className="min-w-0 truncate">{words.text}</span>
      </span>
    );
  }

  const toggle = (entry: UsedByEntry) =>
    save.mutate({ usedBy: toggleEntry(usedBy, entry) }, { onError: (error) => toast.error("Couldn’t change who can use it", { description: failureText(error, "Try again in a moment.") }) });

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <ChoiceButton size="lg" icon={icon}>
              {words.text}
            </ChoiceButton>
          }
        />
        <DropdownMenuContent align="end" className={USED_BY_MENU}>
          {picks ? <UsedByItems value={usedBy} choices={choices} onToggle={toggle} keepsOne /> : null}
          {picks && keeps ? <DropdownMenuSeparator /> : null}
          {keeps ? (
            <DropdownMenuItem onClick={() => setMoving("me")}>
              <HugeiconsIcon icon={LockIcon} strokeWidth={1.5} aria-hidden />
              Only me…
            </DropdownMenuItem>
          ) : null}
          {shares ? (
            <DropdownMenuItem onClick={() => setMoving("workspace")}>
              <HugeiconsIcon icon={UserMultipleIcon} strokeWidth={1.5} aria-hidden />
              Share with the team…
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <KeepConfirm account={account} open={moving === "me"} onOpenChange={(open) => !open && setMoving(null)} />
      <ShareConfirm account={account} open={moving === "workspace"} onOpenChange={(open) => !open && setMoving(null)} />
    </>
  );
}

/** What stops, in a soft gray box. */
function ChangeList({ lines, loading, error }: { lines: ChangeLine[]; loading: boolean; error: unknown }) {
  return (
    <div className="flex flex-col gap-2.5 rounded-xl bg-muted px-4 py-3.5 text-sm text-foreground">
      {loading ? (
        <>
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-4 w-72" />
        </>
      ) : error ? (
        <p className="text-muted-foreground">Couldn’t check what stops. {failureText(error, "Try again in a moment.")}</p>
      ) : lines.length === 0 ? (
        <p className="text-muted-foreground">Nothing else stops.</p>
      ) : (
        lines.map((line, index) => (
          <p key={index}>
            {line.map((part, at) => (
              <span key={at} className={part.muted ? "text-muted-foreground" : undefined}>
                {part.text}
              </span>
            ))}
          </p>
        ))
      )}
    </div>
  );
}

/** Takes a shared account for oneself. */
function KeepConfirm({ account, open, onOpenChange }: { account: Account; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { workspace } = useActiveWorkspace();
  const change = useChangeOwner(workspace.id);
  const preview = useQuery({
    queryKey: ["plugin-accounts", account.id, "owner-change", "me"],
    queryFn: () => pluginsApi.ownerChange(account.id, "me"),
    enabled: open,
  });
  const keep = () =>
    change.mutate(
      { accountId: account.id, owner: "me" },
      {
        onSuccess: () => {
          onOpenChange(false);
          toast.success(`${account.name} is only yours now`, { description: "Agents use it only when they work for you." });
        },
        onError: (error) => toast.error("Couldn’t keep it to yourself", { description: failureText(error, "Try again in a moment.") }),
      },
    );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>Keep {account.name} to yourself?</DialogTitle>
          <DialogDescription>Agents will use it only when they work for you. Its rules stay as they are.</DialogDescription>
        </DialogHeader>
        <ChangeList lines={preview.data ? ownerChangeLines(preview.data) : []} loading={preview.isPending} error={preview.error} />
        <DialogFooter>
          <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
          <Button shortcut="mod+enter" loading={change.isPending} disabled={preview.isPending} onClick={keep}>
            Keep it to myself
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Shares one's own: which team folders get it, every one to start with, and what stops. */
function ShareConfirm({ account, open, onOpenChange }: { account: Account; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { workspace } = useActiveWorkspace();
  const change = useChangeOwner(workspace.id);
  const { choices, teams } = useUsedByChoices(workspace.id);
  const [usedBy, setUsedBy] = useState<UsedByEntry[]>([]);
  const fieldId = useId();
  // Sharing is for owners and admins: every team folder starts on.
  const everyTeam = everyTeamEntry(choices, true);

  // Each time it opens, it starts from every team folder.
  useEffect(() => {
    if (!open) return;
    setUsedBy(everyTeam);
  }, [open, everyTeam.map((entry) => entry.teamId).join(",")]);

  const teamIds = [...new Set(usedBy.map((entry) => entry.teamId))];
  const preview = useQuery({
    queryKey: ["plugin-accounts", account.id, "owner-change", "workspace", teamIds.join(",")],
    queryFn: () => pluginsApi.ownerChange(account.id, "workspace", teamIds),
    enabled: open && teamIds.length > 0,
  });
  const share = () =>
    change.mutate(
      { accountId: account.id, owner: "workspace", usedBy: usedBy.map(({ teamId, folder }) => ({ teamId, folder })) },
      {
        onSuccess: (saved) => {
          onOpenChange(false);
          const { who, short } = teamWords(saved.usedBy ?? [], teams ?? []);
          toast.success(`${account.name} is shared with ${who === "everyone" ? "everyone" : short}`);
        },
        onError: (error) => toast.error("Couldn’t share it", { description: failureText(error, "Try again in a moment.") }),
      },
    );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>Share {account.name} with the team?</DialogTitle>
          <DialogDescription>Agents working in the team folders you pick can use it. Its name and rules stay as they are.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <label htmlFor={fieldId} className="text-sm font-medium text-foreground">
            Who can use it
          </label>
          <UsedByField id={fieldId} value={usedBy} workspaceId={workspace.id} onChange={setUsedBy} />
        </div>
        {teamIds.length ? <ChangeList lines={preview.data ? ownerChangeLines(preview.data) : []} loading={preview.isPending} error={preview.error} /> : null}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
          <Button shortcut="mod+enter" loading={change.isPending} disabled={usedBy.length === 0} onClick={share}>
            Share it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
