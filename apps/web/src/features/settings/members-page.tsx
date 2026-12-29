import { useQuery, useQueryClient } from "@tanstack/react-query";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useEffect, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@otterflo/ui/components/table";
import {
  ArrowDown01Icon,
  Cancel01Icon,
  CrownIcon,
  HugeiconsIcon,
  Link01Icon,
  Mail01Icon,
  MailSend01Icon,
  UserAdd01Icon,
  UserRemove01Icon,
} from "@otterflo/ui/lib/icons";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { cn } from "@otterflo/ui/lib/utils";
import type { WorkspaceRole } from "@/lib/api/types";
import { roleLabel, useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import {
  invitationsQuery,
  refreshRoleOnForbidden,
  settingsMembersQuery,
  settingsTeamsQuery,
  useCancelInvitation,
  useChangeRole,
  useInvitePeople,
  useRemoveMember,
  type SettingsInvitation,
  type SettingsMember,
  type SettingsTeam,
} from "./api";
import { dayLabel, expiresLabel, lastSeenLabel } from "./format";
import { InviteDialog } from "./invite-dialog";
import { useInviteAsked } from "./to-invite";
import { canManageWorkspace, memberControls, ROLE_OPTIONS, roleChangeAsksFirst } from "./permissions";
import { EmptyBox, LoadError, NarrowLine, PersonAvatar, RowMenuButton, SettingsPage, SettingsSection, SettingsTable, SkeletonRows } from "./settings-page";

/* The columns both tables have, so that people and invitations line up. */
const NAME_COLUMN = "w-[36%] @max-[620px]/page:w-auto";
const ROLE_COLUMN = "w-28 @max-[760px]/page:w-24 @max-[460px]/page:w-[86px]";
const WHEN_COLUMN = "w-28 @max-[760px]/page:w-24 @max-[620px]/page:hidden";
const MENU_COLUMN = "w-13";

/** Teams shown in a member's row before "+2": two short names, or one long one. */
function teamsShown(teams: readonly SettingsTeam[]): number {
  const [first, second] = teams;
  if (!first || !second) return teams.length;
  return first.name.length + second.name.length <= 24 ? 2 : 1;
}

function errorText(error: unknown, workspaceName: string): string {
  if (isApiError(error, "last_owner")) return `${workspaceName} needs an owner. Make someone else an owner first.`;
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}

/**
 * W09, Members: who is in the workspace, their teams, role and when they were last active, and
 * the invitations still open. Owners and admins invite, change roles and remove people.
 */
export function MembersPage() {
  const { me, workspace } = useActiveWorkspace();
  const manage = canManageWorkspace(workspace.role);
  const members = useQuery(settingsMembersQuery(workspace.id));
  const teams = useQuery(settingsTeamsQuery(workspace.id));
  const invitations = useQuery({ ...invitationsQuery(workspace.id), enabled: manage });
  const queryClient = useQueryClient();
  const [inviting, setInviting] = useState(false);
  useInviteAsked(() => manage && setInviting(true));

  // Invitations are for owners and admins: a 403 means this person's role just changed.
  useEffect(() => refreshRoleOnForbidden(queryClient, invitations.error), [queryClient, invitations.error]);
  const [removing, setRemoving] = useState<SettingsMember | null>(null);
  const [promoting, setPromoting] = useState<SettingsMember | null>(null);

  return (
    <SettingsPage
      title="Members"
      action={
        manage ? (
          <Button size="page" shortcut="mod+enter" onClick={() => setInviting(true)}>
            <HugeiconsIcon icon={UserAdd01Icon} strokeWidth={1.75} data-icon="inline-start" />
            Invite people
          </Button>
        ) : null
      }
    >
      {members.isPending ? (
        <SkeletonRows rows={4} />
      ) : members.isError ? (
        <LoadError error={members.error} onRetry={() => void members.refetch()} />
      ) : (
        <MembersTable
          members={members.data}
          teams={teams.data ?? []}
          viewer={{ userId: me.user.id, role: workspace.role }}
          workspaceId={workspace.id}
          workspaceName={workspace.name}
          onRemove={setRemoving}
          onMakeOwner={setPromoting}
        />
      )}

      {manage && !invitations.isError && invitations.data && invitations.data.length > 0 ? (
        <PendingInvitations invitations={invitations.data} workspaceId={workspace.id} />
      ) : null}
      {manage && invitations.isError && !isApiError(invitations.error, "forbidden") ? (
        <LoadError error={invitations.error} onRetry={() => void invitations.refetch()} />
      ) : null}

      {manage ? (
        <InviteDialog open={inviting} onOpenChange={setInviting} workspaceId={workspace.id} teams={teams.data ?? []} />
      ) : null}
      <MakeOwnerDialog
        member={promoting}
        workspaceId={workspace.id}
        workspaceName={workspace.name}
        onClose={() => setPromoting(null)}
      />
      <RemoveMemberDialog
        member={removing}
        workspaceId={workspace.id}
        workspaceName={workspace.name}
        onClose={() => setRemoving(null)}
      />
    </SettingsPage>
  );
}

function MembersTable({
  members,
  teams,
  viewer,
  workspaceId,
  workspaceName,
  onRemove,
  onMakeOwner,
}: {
  members: SettingsMember[];
  teams: SettingsTeam[];
  viewer: { userId: string; role: WorkspaceRole };
  workspaceId: string;
  workspaceName: string;
  onRemove: (member: SettingsMember) => void;
  onMakeOwner: (member: SettingsMember) => void;
}) {
  // Columns the API doesn't fill yet stay out, rather than showing made-up values.
  const showTeams = members.some((member) => Array.isArray(member.teamIds));
  const showLastActive = members.some((member) => member.lastActiveAt !== undefined);
  const teamsById = new Map(teams.map((team) => [team.id, team]));

  if (members.length === 0) return <EmptyBox>No members yet.</EmptyBox>;

  return (
    <SettingsTable>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className={cn(showTeams && NAME_COLUMN)}>Name</TableHead>
          {showTeams ? <TableHead className="@max-[620px]/page:hidden">Team Folders</TableHead> : null}
          <TableHead className={ROLE_COLUMN}>Role</TableHead>
          {/* Kept, empty, until the API sends lastActiveAt: Role stays in line with the invitations below. */}
          <TableHead className={WHEN_COLUMN}>{showLastActive ? "Last active" : null}</TableHead>
          <TableHead className={MENU_COLUMN}>
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {members.map((member) => (
          <MemberRow
            key={member.userId}
            member={member}
            teams={(member.teamIds ?? []).flatMap((id) => teamsById.get(id) ?? [])}
            showTeams={showTeams}
            showLastActive={showLastActive}
            viewer={viewer}
            workspaceId={workspaceId}
            workspaceName={workspaceName}
            onRemove={() => onRemove(member)}
            onMakeOwner={() => onMakeOwner(member)}
          />
        ))}
      </TableBody>
    </SettingsTable>
  );
}

function MemberRow({
  member,
  teams,
  showTeams,
  showLastActive,
  viewer,
  workspaceId,
  workspaceName,
  onRemove,
  onMakeOwner,
}: {
  member: SettingsMember;
  teams: SettingsTeam[];
  showTeams: boolean;
  showLastActive: boolean;
  viewer: { userId: string; role: WorkspaceRole };
  workspaceId: string;
  workspaceName: string;
  onRemove: () => void;
  onMakeOwner: () => void;
}) {
  const changeRole = useChangeRole(workspaceId);
  const controls = memberControls(viewer, member);
  const isYou = member.userId === viewer.userId;
  const name = member.name || member.email;
  const shown = teamsShown(teams);
  const lastActive = isYou ? "Now" : lastSeenLabel(member.lastActiveAt);
  const teamNames = teams.map((team) => team.name).join(", ");

  function setRole(role: WorkspaceRole) {
    if (role === member.role) return;
    // Owners can change anyone's role, so making one asks first.
    if (roleChangeAsksFirst(member.role, role)) {
      onMakeOwner();
      return;
    }
    changeRole.mutate(
      { userId: member.userId, role },
      {
        onSuccess: () => toast.success(`${name} is now ${ROLE_OPTIONS[role].article}`),
        onError: (error) => toast.error(`Couldn't change ${name}'s role`, { description: errorText(error, workspaceName) }),
      },
    );
  }

  return (
    <TableRow className="hover:bg-transparent">
      <TableCell className="h-12 py-1" onPointerEnter={showCutText}>
        <div className="flex min-w-0 items-center gap-3">
          {/* On a phone their name needs the room. */}
          <PersonAvatar name={name} image={member.image} className="@max-[460px]/page:hidden" />
          <div className="flex min-w-0 flex-col">
            <span {...CUT} className="truncate font-medium">
              {name}
              {isYou ? <span className="font-normal text-muted-foreground"> (you)</span> : null}
            </span>
            {member.name ? (
              <span {...CUT} className="truncate text-xs text-muted-foreground">
                {member.email}
              </span>
            ) : null}
            <NarrowLine>{[showLastActive ? lastActive : null, showTeams ? teamNames : null].filter(Boolean).join(" · ")}</NarrowLine>
          </div>
        </div>
      </TableCell>
      {showTeams ? (
        <TableCell className="h-12 @max-[620px]/page:hidden">
          {/* The names in full on hover: with less than 760 only the first has room. */}
          <div className="flex min-w-0 items-center gap-3" title={teams.length > 1 ? teamNames : undefined}>
            {teams.slice(0, shown).map((team, index) => (
              <span key={team.id} className={cn("flex min-w-0 items-center gap-1.5", index > 0 && "@max-[760px]/page:hidden")}>
                <TeamFolderSquare team={team} size={14} />
                <span className="truncate">{team.name}</span>
              </span>
            ))}
            {teams.length > shown ? <span className="shrink-0 text-xs text-muted-foreground @max-[760px]/page:hidden">+{teams.length - shown}</span> : null}
            {teams.length > 1 ? <span className="hidden shrink-0 text-xs text-muted-foreground @max-[760px]/page:inline">+{teams.length - 1}</span> : null}
          </div>
        </TableCell>
      ) : null}
      <TableCell className="h-12">
        {controls.roles.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`${name}'s role: ${roleLabel(member.role)}`}
              disabled={changeRole.isPending}
              className="-ml-2 inline-flex h-7 items-center gap-1 rounded-md pr-1.5 pl-2 text-sm text-foreground transition-colors outline-none hover:bg-accent focus-visible:bg-accent disabled:opacity-50 aria-expanded:bg-accent"
            >
              {roleLabel(member.role)}
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-40">
              <DropdownMenuRadioGroup value={member.role} onValueChange={(value) => setRole(value as WorkspaceRole)}>
                {/* Picking a role closes the menu, so "Owner" asks with nothing left open behind it. */}
                {controls.roles.map((role) => (
                  <DropdownMenuRadioItem key={role} value={role} closeOnClick>
                    {ROLE_OPTIONS[role].label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          roleLabel(member.role)
        )}
      </TableCell>
      <TableCell className={cn("h-12 text-xs text-muted-foreground", WHEN_COLUMN)}>{showLastActive ? lastActive : null}</TableCell>
      <TableCell className="h-12 text-right">
        {controls.canRemove ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<RowMenuButton label={`More for ${name}`} />} />
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem variant="destructive" onClick={onRemove}>
                <HugeiconsIcon icon={UserRemove01Icon} strokeWidth={1.5} />
                Remove from workspace
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </TableCell>
    </TableRow>
  );
}

function PendingInvitations({ invitations, workspaceId }: { invitations: SettingsInvitation[]; workspaceId: string }) {
  return (
    <SettingsSection title="Pending invitations" count={invitations.length}>
      <SettingsTable aria-label="Pending invitations">
        <TableBody>
          {invitations.map((invitation) => (
            <InvitationRow key={invitation.id} invitation={invitation} workspaceId={workspaceId} />
          ))}
        </TableBody>
      </SettingsTable>
    </SettingsSection>
  );
}

function InvitationRow({ invitation, workspaceId }: { invitation: SettingsInvitation; workspaceId: string }) {
  const cancel = useCancelInvitation(workspaceId);
  const resend = useInvitePeople(workspaceId);
  const inviter = invitation.invitedBy.name.split(/\s+/)[0] || invitation.invitedBy.name;
  const invited = `Invited by ${inviter}${invitation.createdAt ? ` · ${dayLabel(invitation.createdAt)}` : ""}`;
  const expires = expiresLabel(invitation.expiresAt);

  return (
    <TableRow className="hover:bg-transparent">
      <TableCell className={cn("h-11 py-1 @max-[760px]/page:w-auto", NAME_COLUMN)} onPointerEnter={showCutText}>
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden
            className="flex size-7 shrink-0 items-center justify-center rounded-full border border-dashed border-border-focus"
          >
            <HugeiconsIcon icon={Mail01Icon} strokeWidth={1.5} className="size-[15px] text-muted-foreground" />
          </span>
          <span className="flex min-w-0 flex-col">
            <span {...CUT} className="truncate">
              {invitation.email}
            </span>
            <NarrowLine under={760}>
              <span className="hidden @max-[620px]/page:inline">{expires} · </span>
              {invited}
            </NarrowLine>
          </span>
        </div>
      </TableCell>
      <TableCell className="h-11 truncate text-xs text-muted-foreground @max-[760px]/page:hidden">{invited}</TableCell>
      <TableCell className={cn("h-11", ROLE_COLUMN)}>{roleLabel(invitation.role)}</TableCell>
      <TableCell className={cn("h-11 text-xs text-muted-foreground", WHEN_COLUMN)}>{expires}</TableCell>
      <TableCell className={cn("h-11 text-right", MENU_COLUMN)}>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<RowMenuButton label={`More for ${invitation.email}`} disabled={cancel.isPending || resend.isPending} />}
          />
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem
              onClick={() => {
                void navigator.clipboard
                  .writeText(`${window.location.origin}/invite/${invitation.id}`)
                  .then(() => toast.success("Invite link copied"))
                  .catch(() => toast.error("Couldn't copy the link"));
              }}
            >
              <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} />
              Copy invite link
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() =>
                resend.mutate(
                  [{ email: invitation.email, role: invitation.role, teamIds: invitation.teamIds }],
                  {
                    onSuccess: ([result]) => {
                      if (result?.status === "fulfilled") toast.success(`Sent a new invitation to ${invitation.email}`);
                      else {
                        const reason = result?.reason instanceof Error ? result.reason.message : undefined;
                        toast.error(`Couldn't invite ${invitation.email} again`, { description: reason });
                      }
                    },
                  },
                )
              }
            >
              <HugeiconsIcon icon={MailSend01Icon} strokeWidth={1.5} />
              Send again
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onClick={() =>
                cancel.mutate(invitation.id, {
                  onSuccess: () => toast.success(`Canceled the invitation to ${invitation.email}`),
                  onError: (error) => toast.error("Couldn't cancel the invitation", { description: error.message }),
                })
              }
            >
              <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.5} />
              Cancel invitation
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </TableCell>
    </TableRow>
  );
}

/** Making someone an owner gives them every role, yours included: it asks first. */
function MakeOwnerDialog({
  member,
  workspaceId,
  workspaceName,
  onClose,
}: {
  member: SettingsMember | null;
  workspaceId: string;
  workspaceName: string;
  onClose: () => void;
}) {
  const changeRole = useChangeRole(workspaceId);
  const shown = useRef<SettingsMember | null>(null);
  if (member) shown.current = member;
  const current = member ?? shown.current;
  const name = current ? current.name || current.email : "";

  return (
    <AlertDialog open={member !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia>
            <HugeiconsIcon icon={CrownIcon} strokeWidth={1.5} />
          </AlertDialogMedia>
          <AlertDialogTitle>Make {name} an owner?</AlertDialogTitle>
          <AlertDialogDescription>Owners can change anyone's role, including yours.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            shortcut="mod+enter"
            loading={changeRole.isPending}
            onClick={() => {
              if (!member) return;
              changeRole.mutate(
                { userId: member.userId, role: "owner" },
                {
                  onSuccess: () => {
                    toast.success(`${name} is now an owner`);
                    onClose();
                  },
                  onError: (error) =>
                    toast.error(`Couldn't change ${name}'s role`, { description: errorText(error, workspaceName) }),
                },
              );
            }}
          >
            Make owner
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function RemoveMemberDialog({
  member,
  workspaceId,
  workspaceName,
  onClose,
}: {
  member: SettingsMember | null;
  workspaceId: string;
  workspaceName: string;
  onClose: () => void;
}) {
  const remove = useRemoveMember(workspaceId);
  // Keep the last person on screen while the dialog closes.
  const shown = useRef<SettingsMember | null>(null);
  if (member) shown.current = member;
  const current = member ?? shown.current;
  const name = current ? current.name || current.email : "";

  return (
    <AlertDialog open={member !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="text-destructive">
            <HugeiconsIcon icon={UserRemove01Icon} strokeWidth={1.5} />
          </AlertDialogMedia>
          <AlertDialogTitle>Remove {name}?</AlertDialogTitle>
          <AlertDialogDescription>
            They lose {workspaceName}'s files, chats and tasks, and their API keys stop working.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            shortcut="mod+backspace"
            loading={remove.isPending}
            onClick={() => {
              if (!member) return;
              remove.mutate(member.userId, {
                onSuccess: () => {
                  toast.success(`Removed ${name}`);
                  onClose();
                },
                onError: (error) => toast.error(`Couldn't remove ${name}`, { description: errorText(error, workspaceName) }),
              });
            }}
          >
            Remove
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

