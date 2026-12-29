import {
  DropdownMenuCheckboxItem,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from "@otterflo/ui/components/dropdown-menu";
import { BubbleChatIcon, CheckmarkSquare02Icon, HugeiconsIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { EVENT_ICONS, TRIGGER_ICONS } from "./bits";
import { ACTION_CHOICES, filterCount, NO_FILTER, toggleTrigger, TRIGGER_CHOICES, useRoutineFilter, type RoutineFilter } from "./filter";

const ACTION_ICONS: Record<NonNullable<RoutineFilter["action"]>, IconSvgElement> = { chat: BubbleChatIcon, task: CheckmarkSquare02Icon };

/** What routines to look at, as a menu's items: the panel's ··· and the list's Filter hold the same, and change the same. */
export function RoutineFilterItems() {
  const { workspace } = useActiveWorkspace();
  const [filter, setFilter] = useRoutineFilter(workspace.id);
  return (
    <>
      <DropdownMenuCheckboxItem checked={filter.mine} onCheckedChange={(mine) => setFilter({ ...filter, mine: Boolean(mine) })}>
        Only mine
      </DropdownMenuCheckboxItem>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuLabel>What starts them</DropdownMenuLabel>
        {TRIGGER_CHOICES.map(({ kind, label }) => (
          <DropdownMenuCheckboxItem key={kind} checked={filter.triggers.includes(kind)} onCheckedChange={() => setFilter(toggleTrigger(filter, kind))}>
            {/* The plugins' one event is mail. */}
            <HugeiconsIcon icon={kind === "plugin" ? EVENT_ICONS["email.received"] : TRIGGER_ICONS[kind]} strokeWidth={1.5} aria-hidden />
            {label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuLabel>What a run does</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={filter.action ?? "any"} onValueChange={(value) => setFilter({ ...filter, action: ACTION_CHOICES.find((choice) => choice.kind === value)?.kind ?? null })}>
          <DropdownMenuRadioItem value="any">Anything</DropdownMenuRadioItem>
          {ACTION_CHOICES.map(({ kind, label }) => (
            <DropdownMenuRadioItem key={kind} value={kind}>
              <HugeiconsIcon icon={ACTION_ICONS[kind]} strokeWidth={1.5} aria-hidden />
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
      {filterCount(filter) ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setFilter(NO_FILTER)}>Show all</DropdownMenuItem>
        </>
      ) : null}
    </>
  );
}
