import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import {
  Add01Icon,
  ArrowDown01Icon,
  Folder01Icon,
  HugeiconsIcon,
  PaintBoardIcon,
  PencilEdit02Icon,
  Tag01Icon,
  UserRemove01Icon,
} from "@otterflo/ui/lib/icons";
import { TEAM_COLORS, teamGradient, type TeamColor } from "@otterflo/ui/lib/team-colors";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { TeamFolderSquare } from "@/features/files/file-icon";
import {
  settingsMembersQuery,
  settingsTeamsQuery,
  useTeamMembers,
  useUpdateTeam,
  type SettingsMember,
  type SettingsTeam,
} from "./api";
import { peopleLabel } from "./format";
import { canManageWorkspace } from "./permissions";
import { EmptyBox, LoadError, PersonAvatar, RowMenuButton, SettingsPage, SkeletonRows } from "./settings-page";
import { TeamDialog, type TeamDialogState } from "./team-dialog";

/**
 * W10, Teams: every team folder on the left, the chosen one on the right with its members.
 * Owners and admins create teams, rename them, change their color and task key, and choose
 * who is in them. General holds everyone, so its people can't change.
 */
export function TeamsPage() {
  const { me, workspace } = useActiveWorkspace();
  const manage = canManageWorkspace(workspace.role);
  const teams = useQuery(settingsTeamsQuery(workspace.id));
  const members = useQuery(settingsMembersQuery(workspace.id));
  const search: { team?: string } = useSearch({ strict: false });
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<TeamDialogState | null>(null);

  const list = teams.data ?? [];
  const selected = list.find((team) => team.id === search.team) ?? list[0] ?? null;

  return (
    <SettingsPage
      title="Team Folders"
      action={
        manage ? (
          <Button shortcut="mod+enter" onClick={() => setDialog({ mode: "create" })}>
            <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
            New team folder
          </Button>
        ) : null
      }
    >
      {teams.isPending ? (
        <SkeletonRows rows={4} height="h-9" />
      ) : teams.isError ? (
        <LoadError error={teams.error} onRetry={() => void teams.refetch()} />
      ) : list.length === 0 ? (
        <EmptyBox icon={Folder01Icon}>No team folders yet.</EmptyBox>
      ) : (
        <div className="flex items-start gap-6">
          <nav aria-label="Team Folders" className="flex w-[340px] shrink-0 flex-col gap-0.5">
            {list.map((team) => (
              <TeamListRow key={team.id} team={team} selected={team.id === selected?.id} />
            ))}
          </nav>
          {selected ? (
            <TeamCard
              team={selected}
              members={members.data ?? null}
              membersError={members.isError ? members.error : null}
              onRetry={() => void members.refetch()}
              viewerId={me.user.id}
              manage={manage}
              workspaceId={workspace.id}
              onEdit={(focus) => setDialog({ mode: "edit", team: selected, focus })}
            />
          ) : null}
        </div>
      )}
      {manage ? (
        <TeamDialog
          state={dialog}
          workspaceId={workspace.id}
          teams={list}
          onClose={() => setDialog(null)}
          onCreated={(team) => void navigate({ ...at.settings("teams"), search: { team: team.id }, replace: true })}
        />
      ) : null}
    </SettingsPage>
  );
}

/** A 36 row: the team's square, its name and how many people are in it. The open team is tinted. */
function TeamListRow({ team, selected }: { team: SettingsTeam; selected: boolean }) {
  return (
    <Link
      {...at.settings("teams")}
      search={{ team: team.id }}
      replace
      aria-current={selected ? "true" : undefined}
      className={cn(
        "flex h-9 shrink-0 items-center gap-3 rounded-xl pr-3 pl-2 transition-colors outline-none hover:bg-accent focus-visible:bg-accent",
        selected && "bg-tint text-tint-foreground hover:bg-tint focus-visible:bg-tint-hover",
      )}
    >
      <TeamFolderSquare team={team} size={24} className="size-[22px] rounded-[6px] [&_svg]:size-[13px]" />
      <span className={cn("min-w-0 flex-1 truncate text-sm font-medium", !selected && "text-foreground")}>{team.name}</span>
      <span className={cn("shrink-0", selected ? "text-sm" : "text-xs text-muted-foreground")}>
        {team.isGeneral ? `Everyone · ${team.memberCount}` : peopleLabel(team.memberCount)}
      </span>
    </Link>
  );
}

function TeamCard({
  team,
  members,
  membersError,
  onRetry,
  viewerId,
  manage,
  workspaceId,
  onEdit,
}: {
  team: SettingsTeam;
  members: SettingsMember[] | null;
  membersError: unknown;
  onRetry: () => void;
  viewerId: string;
  manage: boolean;
  workspaceId: string;
  onEdit: (focus: "name" | "key") => void;
}) {
  const update = useUpdateTeam(workspaceId);
  const membership = useTeamMembers(workspaceId);
  // General holds everyone. Other teams need the API's teamIds to list their people.
  const listable = team.isGeneral || (members?.some((member) => Array.isArray(member.teamIds)) ?? false);
  const people = members
    ? team.isGeneral
      ? members
      : members.filter((member) => member.teamIds?.includes(team.id))
    : [];
  const others = members && listable ? members.filter((member) => !people.includes(member)) : [];
  const editable = manage && !team.isGeneral;

  function setColor(color: TeamColor) {
    if (color === team.color) return;
    update.mutate(
      { teamId: team.id, color },
      { onError: (error) => toast.error(`Couldn't change the color of ${team.name}`, { description: error.message }) },
    );
  }

  function changePeople(change: { add?: string[]; remove?: string[] }, done: string) {
    membership.mutate(
      { teamId: team.id, ...change },
      {
        onSuccess: () => toast.success(done),
        onError: (error) => toast.error(`Couldn't change who is in ${team.name}`, { description: error.message }),
      },
    );
  }

  return (
    <section aria-label={team.name} className="flex min-w-0 flex-1 flex-col rounded-xl border border-border">
      <header className="flex items-center gap-3 border-b border-border py-3.5 pr-3 pl-4">
        <TeamFolderSquare team={team} size={32} />
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="truncate text-md font-semibold">{team.name}</h2>
          <p className="truncate text-xs text-muted-foreground">Task key {team.key}</p>
        </div>
        {manage ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<RowMenuButton label={`More for ${team.name}`} />} />
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={() => onEdit("name")}>
                <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.5} />
                Rename
              </DropdownMenuItem>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <HugeiconsIcon icon={PaintBoardIcon} strokeWidth={1.5} />
                  Color
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-40">
                  <DropdownMenuRadioGroup value={team.color} onValueChange={(value) => setColor(value as TeamColor)}>
                    {TEAM_COLORS.map((color) => (
                      <DropdownMenuRadioItem key={color} value={color}>
                        <TeamSquare color={color} size={12} />
                        {teamGradient(color).label}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuItem onClick={() => onEdit("key")}>
                <HugeiconsIcon icon={Tag01Icon} strokeWidth={1.5} />
                Change task key
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </header>

      <div className="flex flex-col pt-2 pr-3 pb-2 pl-4">
        <div className="flex h-8 shrink-0 items-center gap-2">
          <h3 className="text-sm font-semibold">Members</h3>
          <span className="flex-1 text-xs text-muted-foreground tabular-nums">{team.memberCount}</span>
          {editable && listable ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button variant="outline" size="sm" disabled={membership.isPending} />}
              >
                <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3" />
                Add people
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Add to {team.name}</DropdownMenuLabel>
                  {others.length === 0 ? (
                    <DropdownMenuItem disabled>Everyone is in this team folder</DropdownMenuItem>
                  ) : (
                    others.map((member) => (
                      <DropdownMenuItem
                        key={member.userId}
                        onClick={() =>
                          changePeople({ add: [member.userId] }, `Added ${member.name || member.email} to ${team.name}`)
                        }
                      >
                        <PersonAvatar name={member.name || member.email} image={member.image} size={20} />
                        <span className="min-w-0 flex-1 truncate">{member.name || member.email}</span>
                      </DropdownMenuItem>
                    ))
                  )}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>

        {membersError ? (
          <LoadError error={membersError} onRetry={onRetry} />
        ) : members === null ? (
          <SkeletonRows rows={2} height="h-11" />
        ) : !listable ? (
          <p className="py-3 text-xs text-muted-foreground">This team folder's member list isn't available yet.</p>
        ) : people.length === 0 ? (
          <p className="py-3 text-xs text-muted-foreground">Nobody is in this team folder yet.</p>
        ) : (
          <ul className="flex flex-col">
            {people.map((member) => (
              <li key={member.userId} className="flex h-11 items-center gap-3 border-b border-border last:border-b-0">
                <PersonAvatar name={member.name || member.email} image={member.image} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">
                    {member.name || member.email}
                    {member.userId === viewerId ? <span className="font-normal text-muted-foreground"> (you)</span> : null}
                  </span>
                  {member.name ? <span className="truncate text-xs text-muted-foreground">{member.email}</span> : null}
                </div>
                <div className="flex w-[104px] shrink-0 items-center">
                  {editable ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        aria-label={`${member.name || member.email} can edit ${team.name}`}
                        disabled={membership.isPending}
                        className="inline-flex h-7 items-center gap-1 rounded-md pr-1.5 pl-2 text-sm text-foreground transition-colors outline-none hover:bg-accent focus-visible:bg-accent disabled:opacity-50 aria-expanded:bg-accent"
                      >
                        Can edit
                        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-48">
                        <DropdownMenuRadioGroup value="edit">
                          <DropdownMenuRadioItem value="edit">Can edit</DropdownMenuRadioItem>
                        </DropdownMenuRadioGroup>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={() =>
                            changePeople(
                              { remove: [member.userId] },
                              `Took ${member.name || member.email} out of ${team.name}`,
                            )
                          }
                        >
                          <HugeiconsIcon icon={UserRemove01Icon} strokeWidth={1.5} />
                          Remove from team
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : (
                    <span className="pl-2">Can edit</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

