import { useId } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { ArrowDown01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { LEVELS, MASKS, type Audience, type Level, type Mask } from "./api";
import { MASK_EXAMPLES, MASK_LABELS } from "./rules";
import { LEVEL_LABELS, LevelIcon } from "./source-bits";

/** What was changed here and isn't saved. */
function NotSaved({ className }: { className?: string }) {
  return <span role="img" aria-label="Not saved" title="Not saved" className={cn("size-1.5 shrink-0 rounded-full bg-primary", className)} />;
}

/**
 * What one audience sees of a column: an eye, the masked mark or a crossed eye, and the word where the table
 * has room for it (`--words`, set by `RulesTable`). Native radios, so the arrow keys move between them.
 */
export function LevelControl({ label, value, levels = LEVELS, changed, onChange }: { label: string; value: Level; levels?: readonly Level[]; changed: boolean; onChange: (level: Level) => void }) {
  const name = useId();
  return (
    <div className="flex items-center gap-[7px]">
      <div role="radiogroup" aria-label={label} className="relative flex shrink-0 gap-0.5 rounded-[7px] bg-subtle p-0.5">
        {levels.map((level) => {
          const checked = level === value;
          return (
            <label
              key={level}
              title={LEVEL_LABELS[level]}
              className={cn(
                "relative flex h-5 w-[26px] cursor-default items-center justify-center rounded-[5px] text-muted-foreground transition-colors hover:text-foreground has-[:focus-visible]:text-foreground has-[:focus-visible]:outline has-[:focus-visible]:outline-border-focus pointer-coarse:h-8 pointer-coarse:w-9",
                checked && (level === "masked" ? "bg-tint text-tint-foreground hover:text-tint-foreground" : "bg-segment text-foreground shadow-segment"),
              )}
            >
              <input type="radio" name={name} value={level} checked={checked} onChange={() => onChange(level)} className="sr-only" aria-label={LEVEL_LABELS[level]} />
              <LevelIcon level={level} />
            </label>
          );
        })}
        {/* On its corner: beside it, it could belong to the next one. */}
        {changed ? <NotSaved className="absolute -top-0.5 -right-0.5 ring-2 ring-background" /> : null}
      </div>
      <span aria-hidden className="text-xs whitespace-nowrap text-foreground [display:var(--words,none)]">
        {LEVEL_LABELS[value]}
      </span>
    </div>
  );
}

/** How a column's masked values read, and the menu that changes it, each mask with what it leaves. */
export function MaskMenu({ column, mask, changed, onPick }: { /** Its name. */ column: string; mask: Mask; changed: boolean; onPick: (mask: Mask) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={`Mask for ${column}: ${MASK_LABELS[mask]}`}
            className="-mx-1 flex min-w-0 shrink items-center gap-1 rounded-sm px-1 text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground"
          />
        }
      >
        <span className="truncate">{MASK_LABELS[mask]} mask</span>
        {changed ? <NotSaved /> : null}
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className="size-2.5 shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>How masked values read</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={mask} onValueChange={(next: Mask) => next !== mask && onPick(next)}>
            {MASKS.map((each) => (
              <DropdownMenuRadioItem key={each} value={each} closeOnClick>
                <span className="w-12 shrink-0">{MASK_LABELS[each]}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{MASK_EXAMPLES[each].masked}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The icons of up to three teams for an audience; a dashed square for everyone else. */
export function AudienceSquares({ audience, teams, size = 14 }: { audience: Audience | null; teams: readonly Team[]; size?: 12 | 14 }) {
  if (!audience) return <span aria-hidden className={cn("shrink-0 rounded-[3px] border border-dashed border-border-focus", size === 12 ? "size-3" : "size-3.5")} />;
  const shown = audience.teamIds.map((id) => teams.find((team) => team.id === id)).filter((team): team is Team => Boolean(team)).slice(0, 3);
  return (
    <span aria-hidden className="flex shrink-0 gap-px">
      {shown.map((team) => (
        <TeamFolderSquare key={team.id} team={team} size={size} />
      ))}
    </span>
  );
}

/** What the three signs mean, where the table has no room for their words. */
export function LevelLegend({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground", className)}>
      {LEVELS.map((level) => (
        <span key={level} className="flex items-center gap-1.5">
          <LevelIcon level={level} />
          {LEVEL_LABELS[level]}
        </span>
      ))}
    </div>
  );
}
