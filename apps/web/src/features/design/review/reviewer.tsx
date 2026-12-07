import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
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
import { PropertyPill } from "@otterflo/ui/components/property-pill";
import { HugeiconsIcon, ViewIcon } from "@otterflo/ui/lib/icons";
import { initials } from "@otterflo/ui/lib/tasks";
import { membersQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { PersonMark } from "@/features/tasks/task-bits";
import type { UpdateTaskInput } from "@/features/tasks/types";
import { designPathOf, reviewerOf } from "./checks";

const NOBODY = "none";

/** The change that sets a task's reviewer (`user:<id>`), or clears it (null). */
export function reviewerInput(reviewer: string | null): UpdateTaskInput & { reviewer: string | null } {
  return { reviewer };
}

/** A task shows the Reviewer property when it has a reviewer, or tracks a design (a design request). */
export function showsReviewer(task: object): boolean {
  return Boolean(reviewerOf(task) || designPathOf(task));
}

/** The reviewer's name: from the task, else from the members list. */
export function useReviewerName(task: object): string | null {
  const { workspace } = useActiveWorkspace();
  const reviewer = reviewerOf(task);
  const members = useQuery({ ...membersQuery(workspace.id), enabled: Boolean(reviewer && !reviewer.name) });
  if (!reviewer) return null;
  return reviewer.name ?? members.data?.find((member) => member.userId === reviewer.id)?.name ?? "A former member";
}

/**
 * The Reviewer property (W109): who approves a design request. A pill like the assignee's; its
 * menu picks a person (`reviewer: user:<id>`) or no one. Hidden on tasks that are neither.
 */
export function ReviewerMenu({
  task,
  disabled,
  onPick,
  pillClassName,
}: {
  task: object;
  disabled?: boolean;
  onPick: (reviewer: string | null) => void;
  /** The trigger's look in the task's Properties panel. */
  pillClassName?: string;
}) {
  const { me, workspace } = useActiveWorkspace();
  const members = useQuery(membersQuery(workspace.id));
  const reviewer = reviewerOf(task);
  const name = useReviewerName(task);
  const value = reviewer ? `user:${reviewer.id}` : NOBODY;
  const people = useMemo(
    () => [...(members.data ?? [])].sort((a, b) => Number(b.userId === me.user.id) - Number(a.userId === me.user.id) || a.name.localeCompare(b.name)),
    [members.data, me.user.id],
  );
  if (!showsReviewer(task)) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={
          <PropertyPill
            tone={reviewer ? "default" : "empty"}
            className={pillClassName}
            aria-label={name ? `Reviewer: ${name}` : "Reviewer"}
            icon={
              reviewer && name ? (
                <Avatar size="2xs">
                  <AvatarFallback>{initials(name, 1)}</AvatarFallback>
                </Avatar>
              ) : (
                <HugeiconsIcon icon={ViewIcon} strokeWidth={1.75} aria-hidden />
              )
            }
          >
            {name ?? "Reviewer"}
          </PropertyPill>
        }
      />
      <DropdownMenuContent className="max-h-72 w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Who approves</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={value}
            onValueChange={(next) => {
              if (next === value) return;
              onPick(next === NOBODY ? null : String(next));
            }}
          >
            {people.map((member) => (
              <DropdownMenuRadioItem key={member.userId} value={`user:${member.userId}`}>
                <PersonMark name={member.name} />
                <span className="truncate">{member.userId === me.user.id ? `${member.name} (you)` : member.name}</span>
              </DropdownMenuRadioItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuRadioItem value={NOBODY}>No one</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
