import { useRef, useState } from "react";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { Button } from "@otterflo/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@otterflo/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { FieldError } from "@otterflo/ui/components/field";
import { Label } from "@otterflo/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import { composing } from "@otterflo/ui/lib/composing";
import { Cancel01Icon, HugeiconsIcon, UnfoldMoreIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { InvitationRole } from "@/lib/api/types";
import { addEmails } from "@/features/onboarding/workspace-form";
import { useInvitePeople, type SettingsTeam } from "./api";

const ROLES: Record<InvitationRole, string> = { member: "Member", admin: "Admin" };

/**
 * Invite people (W09's main action): addresses as chips, a role, and teams besides General.
 * Each address is sent on its own; the ones that fail stay in the field with the reason.
 */
export function InviteDialog({
  open,
  onOpenChange,
  workspaceId,
  teams,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  teams: readonly SettingsTeam[];
}) {
  const invite = useInvitePeople(workspaceId);
  const [emails, setEmails] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const [role, setRole] = useState<InvitationRole>("member");
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const choosable = teams.filter((team) => !team.isGeneral);

  function reset() {
    setEmails([]);
    setTyped("");
    setRole("member");
    setTeamIds([]);
    setError(null);
  }

  function addTyped(value = typed): string[] {
    const { emails: next, rejected } = addEmails(emails, value);
    setEmails(next);
    setTyped(rejected.join(" "));
    setError(rejected.length ? `“${rejected[0]}” isn't an email address.` : null);
    return next;
  }

  async function submit() {
    if (typed.trim() && addEmails(emails, typed).rejected.length) {
      addTyped();
      return;
    }
    const list = addTyped();
    if (list.length === 0) {
      setError("Add an email address.");
      input.current?.focus();
      return;
    }
    const results = await invite.mutateAsync(
      list.map((email) => ({ email, role, teamIds: teamIds.length ? teamIds : undefined })),
    );
    const failed = list.flatMap((email, index) => {
      const result = results[index];
      return result?.status === "rejected" ? [{ email, reason: result.reason as unknown }] : [];
    });
    const sent = list.length - failed.length;
    if (sent > 0) {
      toast.success(sent === 1 ? `Invited ${list.find((email) => !failed.some((f) => f.email === email))}` : `Invited ${sent} people`);
    }
    if (failed.length === 0) {
      onOpenChange(false);
      reset();
      return;
    }
    setEmails(failed.map((item) => item.email));
    const reason = failed[0]!.reason instanceof Error ? failed[0]!.reason.message : "It didn't go out.";
    setError(failed.length === 1 ? `${failed[0]!.email}: ${reason}` : `${failed.length} invitations didn't go out. ${reason}`);
  }

  const teamSummary =
    teamIds.length === 0
      ? "Only General"
      : choosable
          .filter((team) => teamIds.includes(team.id))
          .map((team) => team.name)
          .join(", ");

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>Invite people</DialogTitle>
          <DialogDescription>They get an email with a link that works for 7 days.</DialogDescription>
        </DialogHeader>
        <form
          id="invite-people"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          className="flex flex-col gap-4"
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="invite-emails">Email addresses</Label>
            <div
              onClick={() => input.current?.focus()}
              className={cn(
                "flex min-h-16 cursor-text flex-wrap content-start items-center gap-[5px] rounded-lg border border-input bg-field p-[5px] transition-colors has-[input:focus-visible]:border-border-focus",
                error && "border-destructive",
              )}
            >
              {emails.map((email) => (
                <span
                  key={email}
                  className="flex h-[22px] items-center gap-[5px] rounded-sm border border-border bg-muted pr-[5px] pl-[3px] text-xs"
                >
                  <span
                    aria-hidden
                    className="flex size-4 items-center justify-center rounded-full border border-border bg-background text-[9px] leading-[10px] font-semibold"
                  >
                    {email.charAt(0).toUpperCase()}
                  </span>
                  {email}
                  <button
                    type="button"
                    aria-label={`Remove ${email}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      setEmails(emails.filter((item) => item !== email));
                    }}
                    className="flex items-center rounded-[3px] text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
                  >
                    <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-3" />
                  </button>
                </span>
              ))}
              <input
                ref={input}
                id="invite-emails"
                type="email"
                multiple
                autoFocus
                autoComplete="off"
                placeholder={emails.length === 0 ? "sam@acme.example, dana@acme.example" : undefined}
                value={typed}
                aria-invalid={error ? true : undefined}
                onChange={(event) => {
                  const value = event.target.value;
                  if (/[\s,;]$/.test(value)) addTyped(value);
                  else setTyped(value);
                }}
                onPaste={(event) => {
                  const pasted = event.clipboardData.getData("text");
                  if (!/[\s,;]/.test(pasted.trim())) return;
                  event.preventDefault();
                  addTyped(`${typed} ${pasted}`);
                }}
                onKeyDown={(event) => {
                  if (composing(event.nativeEvent)) return;
                  if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && typed.trim()) {
                    event.preventDefault();
                    addTyped();
                  } else if (event.key === "Backspace" && !typed && emails.length > 0) {
                    setEmails(emails.slice(0, -1));
                  }
                }}
                onBlur={() => {
                  if (typed.trim()) addTyped();
                }}
                className="h-[22px] min-w-40 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
            <FieldError>{error}</FieldError>
          </div>

          <div className="grid grid-cols-[160px_minmax(0,1fr)] gap-3">
            <div className="flex flex-col gap-2">
              <Label id="invite-role-label">Role</Label>
              <Select value={role} onValueChange={(value) => setRole(value as InvitationRole)} items={ROLES}>
                <SelectTrigger size="lg" aria-labelledby="invite-role-label" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="member">Member</SelectItem>
                  <SelectItem value="admin">Admin</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex min-w-0 flex-col gap-2">
              <Label id="invite-teams-label">Team Folders</Label>
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-labelledby="invite-teams-label"
                  disabled={choosable.length === 0}
                  className="flex h-8 w-full min-w-0 items-center justify-between gap-1.5 rounded-lg border border-input bg-field pr-2 pl-2.5 text-sm text-foreground transition-colors outline-none focus-visible:border-border-focus disabled:opacity-50 aria-expanded:border-border-focus"
                >
                  <span className={cn("truncate", teamIds.length === 0 && "text-muted-foreground")}>{teamSummary}</span>
                  <HugeiconsIcon icon={UnfoldMoreIcon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-(--anchor-width)">
                  {choosable.map((team) => (
                    <DropdownMenuCheckboxItem
                      key={team.id}
                      checked={teamIds.includes(team.id)}
                      onCheckedChange={(checked) =>
                        setTeamIds((ids) => (checked ? [...ids, team.id] : ids.filter((id) => id !== team.id)))
                      }
                    >
                      <TeamFolderSquare team={team} size={14} />
                      <span className="truncate">{team.name}</span>
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </form>
        <DialogFooter>
          <span className="mr-auto text-xs text-muted-foreground">Everyone joins General</span>
          <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
          <Button type="submit" form="invite-people" shortcut="mod+enter" loading={invite.isPending}>
            Invite
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
