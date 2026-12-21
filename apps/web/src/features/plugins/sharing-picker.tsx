import { useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { FieldError } from "@otterflo/ui/components/field";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { ArrowDown01Icon, HugeiconsIcon, LockIcon, UserMultipleIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { pluginsApi, useChangeOwner } from "./api";
import { teamList } from "./format";
import { ownerChangeLines, sharingState, type ChangeLine } from "./sharing";
import { everyTeamEntry, UsedByField, useUsedByChoices } from "./used-by";
import type { Account, OwnerChoice, UsedByEntry } from "./types";

/*
 * P20: "Shared with the team ⌄" in the account strip, beside Use in a chat. Picking the other
 * choice opens a confirm that lists what stops; sharing also asks which team folders get it
 * (General first). Its name and rules stay either way.
 */

/** The picker, or nothing when the caller can't move the account (someone else's own, a member on a shared one). */
export function SharingPicker({ account }: { account: Account }) {
  const { workspace, me } = useActiveWorkspace();
  const state = sharingState(account, { userId: me.user.id, role: workspace.role });
  const [moving, setMoving] = useState<OwnerChoice | null>(null);
  if (!state) return null;
  const shared = state.current === "workspace";
  const usedBy = teamList((account.usedBy ?? []).map((entry) => entry.name));
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" className="shrink-0" />}>
          <HugeiconsIcon icon={shared ? UserMultipleIcon : LockIcon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
          {shared ? "Shared with the team" : "Only me"}
          <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} data-icon="inline-end" className="size-3.5 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Who can use {account.name}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={state.current}
              onValueChange={(value: OwnerChoice) => {
                if (value !== state.current) setMoving(value);
              }}
            >
              <DropdownMenuRadioItem value="workspace" disabled={!state.canShare} closeOnClick className="items-start py-1.5">
                <HugeiconsIcon icon={UserMultipleIcon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-sm text-foreground">Shared with the team</span>
                  <span className="text-xs text-muted-foreground">
                    {shared
                      ? `${usedBy || "Nobody"} ${account.usedBy && account.usedBy.length > 1 ? "use" : "uses"} it · change folders below`
                      : state.canShare
                        ? "Agents in the team folders you pick use it"
                        : "Only owners and admins can share an account"}
                  </span>
                </span>
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="me" disabled={!state.canKeep} closeOnClick className="items-start py-1.5">
                <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-sm text-foreground">Only me</span>
                  <span className="text-xs text-muted-foreground">{shared ? "It becomes yours: agents use it only when working for you" : "Agents use it only when working for you"}</span>
                </span>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <KeepConfirm account={account} open={moving === "me"} onOpenChange={(open) => !open && setMoving(null)} />
      <ShareConfirm account={account} open={moving === "workspace"} onOpenChange={(open) => !open && setMoving(null)} />
    </>
  );
}

/** What stops, as P20's gray box; "Nothing else stops." when the list is empty. */
function ChangeList({ lines, loading, error }: { lines: ChangeLine[]; loading: boolean; error: unknown }) {
  return (
    <div className="flex flex-col gap-2.5 rounded-lg bg-sidebar px-4 py-3.5 text-sm text-foreground">
      {loading ? (
        <>
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-4 w-72" />
        </>
      ) : error ? (
        <p className="text-muted-foreground">Couldn’t check what stops. {error instanceof Error ? error.message : ""}</p>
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

/** → Only me: "Keep {name} to yourself?" with what stops. */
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
        onError: (error) => toast.error("Couldn't keep it to yourself", { description: error instanceof Error ? error.message : undefined }),
      },
    );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[640px]">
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

/** → Shared with the team: which team folders get it (every one to start with), then what stops. */
function ShareConfirm({ account, open, onOpenChange }: { account: Account; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { workspace } = useActiveWorkspace();
  const change = useChangeOwner(workspace.id);
  const { choices } = useUsedByChoices(workspace.id);
  const [usedBy, setUsedBy] = useState<UsedByEntry[]>([]);
  const [missing, setMissing] = useState(false);
  const fieldId = useId();
  // Sharing is for owners and admins: every team folder starts on.
  const everyTeam = everyTeamEntry(choices, true);

  // Each time it opens, it starts from every team folder.
  useEffect(() => {
    if (!open) return;
    setUsedBy(everyTeam);
    setMissing(false);
  }, [open, everyTeam.map((entry) => entry.teamId).join(",")]);

  const teamIds = [...new Set(usedBy.map((entry) => entry.teamId))];
  const preview = useQuery({
    queryKey: ["plugin-accounts", account.id, "owner-change", "workspace", teamIds.join(",")],
    queryFn: () => pluginsApi.ownerChange(account.id, "workspace", teamIds),
    enabled: open && teamIds.length > 0,
  });
  const share = () => {
    if (usedBy.length === 0) {
      setMissing(true);
      return;
    }
    change.mutate(
      { accountId: account.id, owner: "workspace", usedBy: usedBy.map(({ teamId, folder }) => ({ teamId, folder })) },
      {
        onSuccess: (saved) => {
          onOpenChange(false);
          toast.success(`${account.name} is shared with ${teamList((saved.usedBy ?? []).map((entry) => entry.name)) || "the team"}`);
        },
        onError: (error) => toast.error("Couldn't share it", { description: error instanceof Error ? error.message : undefined }),
      },
    );
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>Share {account.name} with the team?</DialogTitle>
          <DialogDescription>Agents working in the team folders you pick can use it. Its name and rules stay as they are.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <label htmlFor={fieldId} className="text-sm font-medium text-foreground">
            Who can use it
          </label>
          <UsedByField
            id={fieldId}
            value={usedBy}
            workspaceId={workspace.id}
            invalid={missing && usedBy.length === 0}
            onChange={(next) => {
              setUsedBy(next);
              setMissing(false);
            }}
          />
          {missing && usedBy.length === 0 ? <FieldError>Pick at least one team folder or subfolder.</FieldError> : null}
        </div>
        {teamIds.length ? <ChangeList lines={preview.data ? ownerChangeLines(preview.data) : []} loading={preview.isPending} error={preview.error} /> : null}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
          <Button shortcut="mod+enter" loading={change.isPending} onClick={share}>
            Share it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
