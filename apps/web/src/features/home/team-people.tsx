import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Face } from "@otterflo/ui/components/face";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { HugeiconsIcon, PlusSignCircleIcon } from "@otterflo/ui/lib/icons";
import { useTeamMembers } from "@/features/settings/api";
import { canManageWorkspace } from "@/features/settings/permissions";
import { toInvite } from "@/features/settings/to-invite";
import { membersQuery } from "@/lib/api/queries";
import type { Member, Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";

type Person = Member & { teamIds?: string[] };

const NONE: readonly Person[] = [];
/** Faces at most. */
const FACES = 4;

/** The team's people: everyone for General, else those whose teams include it. */
export function teamMembers<One extends Person>(team: Pick<Team, "id" | "isGeneral">, members: readonly One[]): One[] {
  return team.isGeneral ? [...members] : members.filter((member) => member.teamIds?.includes(team.id));
}

const nameOf = ({ name, email }: Pick<Member, "name" | "email">) => name || email;

/** Who is in the team folder, at the right of its name, and for owners and admins the way to add somebody. */
export function TeamPeople({ team }: { team: Team }) {
  const { workspace } = useActiveWorkspace();
  const members = useQuery(membersQuery(workspace.id)).data as readonly Person[] | undefined;
  const people = teamMembers(team, members ?? NONE);
  if (!members) return null;
  // One more face takes no more room than "+1".
  const shown = people.length === FACES + 1 ? people : people.slice(0, FACES);
  const rest = people.slice(shown.length);
  return (
    <div className="flex items-center gap-1">
      <ul aria-label={`People in ${team.name}`} className="flex items-center gap-1">
        {shown.map((person) => (
          <li key={person.userId} className="flex">
            <Face name={nameOf(person)} picture={person.image} size={26} />
          </li>
        ))}
        {rest.length > 0 ? (
          <li title={rest.map(nameOf).join(", ")} className="px-1 text-xs text-muted-foreground">
            +{rest.length.toLocaleString("en-US")}
          </li>
        ) : null}
      </ul>
      {canManageWorkspace(workspace.role) ? <AddPeople team={team} others={members.filter((member) => !people.includes(member))} /> : null}
    </div>
  );
}

const ADD = "ml-0.5 flex size-7 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground data-popup-open:bg-accent data-popup-open:text-foreground";
const ADD_ICON = <HugeiconsIcon icon={PlusSignCircleIcon} strokeWidth={1.5} aria-hidden className="size-5" />;

function AddPeople({ team, others }: { team: Team; others: readonly Person[] }) {
  const { workspace } = useActiveWorkspace();
  const membership = useTeamMembers(workspace.id);
  // Everyone in the workspace is in General: more people come by an invitation.
  if (team.isGeneral) {
    return (
      <Tooltip>
        <TooltipTrigger render={<Link {...toInvite()} aria-label="Invite people" className={ADD} />}>{ADD_ICON}</TooltipTrigger>
        <TooltipContent side="bottom">Invite people</TooltipContent>
      </Tooltip>
    );
  }
  const add = (person: Person) =>
    membership.mutate(
      { teamId: team.id, add: [person.userId] },
      {
        onSuccess: () => toast.success(`Added ${nameOf(person)} to ${team.name}`),
        onError: (error) => toast.error(`Couldn't add ${nameOf(person)} to ${team.name}`, { description: error.message }),
      },
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="Add people" title="Add people" disabled={membership.isPending} className={ADD}>
        {ADD_ICON}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[min(26rem,var(--available-height))] w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Add to {team.name}</DropdownMenuLabel>
          {others.length === 0 ? <DropdownMenuItem disabled>Everyone is in this team folder</DropdownMenuItem> : null}
          {others.map((person) => (
            <DropdownMenuItem key={person.userId} onClick={() => add(person)} onPointerEnter={showCutText}>
              <Face aria-hidden name={nameOf(person)} picture={person.image} size={20} />
              <span {...CUT} className="min-w-0 flex-1 truncate">
                {nameOf(person)}
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
