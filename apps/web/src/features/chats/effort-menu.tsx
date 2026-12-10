import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { AiBrain02Icon, ArrowDown01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { EFFORTS, effortHints, effortLabels, isEffort, type Effort } from "@/lib/effort";

/** The composer's effort: the level shown and how to change it. */
export interface EffortChoice {
  value: Effort;
  onChange: (effort: Effort) => void;
}

/*
 * How hard the built-in agent thinks (contracts/model-routing.md, "Effort"), next to the agent
 * menu in the composer: a compact trigger with the level's name, and the six levels in a menu.
 * The picked level has the check, never another weight. Ultra says what it does in one line.
 */
export function EffortMenu({ effort, disabled }: { effort: EffortChoice; disabled?: boolean }) {
  const label = effortLabels[effort.value];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={`Effort: ${label}`}
        className="flex h-7 min-w-0 shrink-0 items-center gap-1 rounded-md px-1.5 text-sm text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent disabled:opacity-50 aria-expanded:bg-accent aria-expanded:text-foreground"
      >
        <HugeiconsIcon icon={AiBrain02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
        <span className="truncate">{label}</span>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Effort</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={effort.value} onValueChange={(value) => isEffort(value) && effort.onChange(value)}>
            {EFFORTS.map((level) => (
              <EffortItem key={level} level={level} />
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function EffortItem({ level }: { level: Effort }) {
  const hint = effortHints[level];
  return (
    <DropdownMenuRadioItem value={level} className={hint ? "h-auto py-1.5" : "h-7"}>
      {hint ? (
        <span className="flex min-w-0 flex-col">
          <span>{effortLabels[level]}</span>
          <span className="text-xs text-muted-foreground">{hint}</span>
        </span>
      ) : (
        effortLabels[level]
      )}
    </DropdownMenuRadioItem>
  );
}
