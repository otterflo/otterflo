import { useQuery } from "@tanstack/react-query";
import { useMemo, type ReactElement } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { membersQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { PersonMark } from "@/features/tasks/task-bits";
import { setViewAs, useViewAs } from "./api";

const MYSELF = "me";

/** Whether the person may preview a design as someone else: owners and admins (contracts/design.md, "Preview as"). */
export function useCanPreviewAs(): boolean {
  const { workspace } = useActiveWorkspace();
  return workspace.role === "owner" || workspace.role === "admin";
}

/**
 * Preview as (W108): pick a member to see the design's live values as they would, never more
 * than the person picking can see. The inspector and the bar open the same menu.
 */
export function ViewAsMenu({ nodeId, trigger, align = "start" }: { nodeId: string; trigger: ReactElement; align?: "start" | "center" | "end" }) {
  const { me, workspace } = useActiveWorkspace();
  const viewAs = useViewAs(nodeId);
  const members = useQuery(membersQuery(workspace.id));
  const people = useMemo(
    () => (members.data ?? []).filter((member) => member.userId !== me.user.id).sort((a, b) => a.name.localeCompare(b.name)),
    [members.data, me.user.id],
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align={align} className="max-h-72 w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Preview the values as</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={viewAs?.userId ?? MYSELF}
            onValueChange={(value) => {
              if (value === MYSELF) return setViewAs(nodeId, null);
              const member = people.find((person) => person.userId === value);
              if (member) setViewAs(nodeId, { userId: member.userId, name: member.name });
            }}
          >
            <DropdownMenuRadioItem value={MYSELF}>
              <PersonMark name={me.user.name} />
              Yourself
            </DropdownMenuRadioItem>
            {people.length > 0 ? <DropdownMenuSeparator /> : null}
            {people.map((member) => (
              <DropdownMenuRadioItem key={member.userId} value={member.userId}>
                <PersonMark name={member.name} />
                <span className="truncate">{member.name}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
