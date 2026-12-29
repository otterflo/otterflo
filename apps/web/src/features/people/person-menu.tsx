import { usePrefetchQuery, useQuery } from "@tanstack/react-query";
import { useMemo, type ReactElement, type ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Face } from "@otterflo/ui/components/face";
import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot";
import { Spinner } from "@otterflo/ui/components/spinner";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { RefreshIcon } from "@otterflo/ui/lib/icons";
import type { TaskAssignee } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { membersQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { agentRows, peopleRows, whoRef, type Who, type WhoRow } from "./people-rows";

export interface PersonMenuProps<T extends string> {
  /** Who is chosen: a person or an agent, a `value` of `first`, or null for no one. */
  value: Who | NoInfer<T> | null;
  /** Not called for the one that is chosen already. */
  onPick: (who: TaskAssignee | NoInfer<T> | null) => void;
  /** The button that opens it. It says who is chosen: this only has the list. */
  trigger: ReactElement;
  /** Agents that can be picked too, under the people. */
  agents?: readonly { id: string; name: string }[];
  /** What the last choice is called ("No lead"), or false where it has to be someone. */
  noOne?: string | false;
  /** Choices that aren't one person, above the people: "Everyone", "Me". A `Face` as the icon is 20, and "No one" has `<Nobody />`. */
  first?: readonly { value: T; label: string; icon: PartIcon }[];
  /** Somebody to leave out, by user id: you, where "Me" is a choice, or the one who checks when a second is picked. */
  exclude?: string | null;
  /** A quiet heading: "Assign to". */
  label?: string;
  disabled?: boolean;
  align?: "start" | "center" | "end";
}

/**
 * Picks one of the workspace's people: you first, then everyone else by name, then agents, then "No one".
 *
 * `<PersonMenu value={task.assignee} onPick={(who) => save(who && whoRef(who))} agents={agents} trigger={<ChoiceButton>{name}</ChoiceButton>} />`
 *
 * It knows the workspace's people itself. Agents come from the page, because which of them can be picked
 * depends on what for.
 */
export function PersonMenu<T extends string = never>({ trigger, disabled, align, ...choices }: PersonMenuProps<T>) {
  const { workspace } = useActiveWorkspace();
  // Asked for once, when the button shows, so the list is there when it opens.
  usePrefetchQuery(membersQuery(workspace.id));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={disabled} render={trigger} />
      <DropdownMenuContent align={align} className="max-h-[min(26rem,var(--available-height))] w-60">
        <Choices {...choices} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const NO_ONE = "no-one";

/** Only there while the menu is open, so a page with 500 of them has 500 buttons and no list. */
function Choices<T extends string>({ value, onPick, agents, noOne = "No one", first = [], exclude, label }: Omit<PersonMenuProps<T>, "trigger" | "disabled" | "align">) {
  const { me, workspace } = useActiveWorkspace();
  const members = useQuery(membersQuery(workspace.id));
  const who = typeof value === "string" ? null : value;
  const people = useMemo(
    () => peopleRows({ me: { ...me.user, userId: me.user.id }, members: members.data, exclude, chosen: who }),
    [me.user, members.data, exclude, who],
  );
  const chosen = typeof value === "string" ? `first:${value}` : value ? whoRef(value) : NO_ONE;

  const choice = (ref: string, pick: TaskAssignee | T | null, name: string, face: ReactNode, { you, email }: Pick<WhoRow, "you" | "email"> = {}) => (
    <DropdownMenuRadioItem key={ref} value={ref} label={name} closeOnClick onClick={() => ref !== chosen && onPick(pick)} onPointerEnter={showCutText}>
      <Place>{face}</Place>
      <span {...CUT} className={cn("truncate", email ? "max-w-25 shrink-0" : "min-w-0")}>
        {name}
      </span>
      {you ? <span className="-ml-1 shrink-0 text-muted-foreground">(you)</span> : null}
      {email ? (
        <span {...CUT} className="min-w-0 truncate text-xs text-muted-foreground">
          {email}
        </span>
      ) : null}
    </DropdownMenuRadioItem>
  );
  const row = ({ who: one, picture, ...beside }: WhoRow) =>
    choice(
      whoRef(one),
      one,
      one.name,
      one.type === "agent" ? <Face agent={{ harness: one.id, name: one.name }} size={20} aria-hidden /> : <Face name={one.name} picture={picture} size={20} aria-hidden />,
      beside,
    );

  const parts: ReactNode[][] = [
    first.map(({ value, label, icon }) => choice(`first:${value}`, value, label, <IconSlot icon={icon} />)),
    [...people.map(row), members.data ? null : <OthersToCome key="others" failed={!members.isFetching} onRetry={() => void members.refetch()} />].filter(Boolean),
    agentRows(agents, who).map(row),
    noOne === false ? [] : [choice(NO_ONE, null, noOne, <Nobody />)],
  ].filter((part) => part.length > 0);

  return (
    <DropdownMenuRadioGroup value={chosen}>
      {label ? <DropdownMenuLabel>{label}</DropdownMenuLabel> : null}
      {parts.flatMap((part, index) => (index === 0 ? part : [<DropdownMenuSeparator key={`line-${index}`} />, ...part]))}
    </DropdownMenuRadioGroup>
  );
}

/** What a face takes, so all names start at the same place. */
function Place({ children }: { children: ReactNode }) {
  return <span className="flex size-5 shrink-0 items-center justify-center">{children}</span>;
}

/** Where a face would be, for "No one". */
export const Nobody = () => <span className="size-5 shrink-0 rounded-full border border-dashed border-border-focus" />;

/** In the place of the other people, until they are here. */
function OthersToCome({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  return failed ? (
    <DropdownMenuItem closeOnClick={false} onClick={onRetry}>
      <Place>
        <IconSlot icon={RefreshIcon} />
      </Place>
      Can't load people. Try again
    </DropdownMenuItem>
  ) : (
    <DropdownMenuItem disabled>
      <Place>
        <Spinner variant="current" aria-hidden />
      </Place>
      Loading people
    </DropdownMenuItem>
  );
}
