import { useId } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { HugeiconsIcon, UserIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { MASKS, type Audience, type Level, type Mask, type RulesColumn } from "./api";
import { MASK_EXAMPLES, MASK_LABELS } from "./rules";
import { LEVEL_LABELS, LevelIcon } from "./source-bits";

/*
 * The per-column controls of Masking (W38): a level for each audience, and the mask's chip. The
 * rules grid, the column search and the recommended rules' list all use them.
 */

/**
 * Three icon segments (W38): an eye, the masked mark, a crossed eye, and the level in words.
 * Native radios, so the arrow keys move between them. Focus darkens the segment's line.
 */
export function LevelControl({
  label,
  value,
  levels = ["visible", "masked", "hidden"],
  changed,
  onChange,
}: {
  label: string;
  value: Level;
  levels?: readonly Level[];
  changed: boolean;
  onChange: (level: Level) => void;
}) {
  const name = useId();
  return (
    <div className="flex items-center gap-[7px]">
      <div role="radiogroup" aria-label={label} className="flex gap-0.5 rounded-[7px] bg-muted p-0.5">
        {levels.map((level) => {
          const checked = level === value;
          return (
            <label
              key={level}
              title={LEVEL_LABELS[level]}
              className={cn(
                "flex h-5 w-[26px] cursor-default items-center justify-center rounded-[5px] border border-transparent text-border-focus transition-colors hover:text-foreground has-[:focus-visible]:border-border-focus has-[:focus-visible]:text-foreground",
                checked && level !== "masked" && "border-border bg-background text-foreground dark:bg-accent",
                checked && level === "masked" && "border-tint-foreground/30 bg-tint text-tint-foreground",
              )}
            >
              <input type="radio" name={name} value={level} checked={checked} onChange={() => onChange(level)} className="sr-only" aria-label={LEVEL_LABELS[level]} />
              <LevelIcon level={level} />
            </label>
          );
        })}
      </div>
      <span className={cn("text-xs whitespace-nowrap", value === "masked" ? "font-medium text-tint-foreground" : "text-foreground")}>{LEVEL_LABELS[value]}</span>
      {changed ? <span aria-label="Not saved" role="img" className="size-1.5 shrink-0 rounded-full bg-warning" /> : null}
    </div>
  );
}

/** The mask's chip next to a column's name; it opens the masks, each with what it leaves. */
export function MaskMenu({ column, changed, onPick }: { column: Pick<RulesColumn, "name" | "mask">; changed: boolean; onPick: (mask: Mask) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={`Mask for ${column.name}: ${MASK_LABELS[column.mask]}`}
            className="flex h-[18px] shrink-0 items-center gap-1 rounded-sm bg-tint pr-1.5 pl-1 text-2xs font-medium text-tint-foreground outline-none hover:bg-tint-hover focus-visible:bg-tint-hover aria-expanded:bg-tint-hover"
          />
        }
      >
        <HugeiconsIcon icon={UserIcon} strokeWidth={2} className="size-3" />
        {MASK_LABELS[column.mask]}
        {changed ? <span aria-hidden className="size-1 rounded-full bg-warning" /> : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>How masked values read</DropdownMenuLabel>
          {MASKS.map((mask) => (
            <DropdownMenuItem key={mask} onClick={() => onPick(mask)}>
              <span className={cn("w-12 shrink-0", mask === column.mask && "font-semibold")}>{MASK_LABELS[mask]}</span>
              <span className="truncate text-muted-foreground">{MASK_EXAMPLES[mask].masked}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One or two team squares for an audience; a dashed one for Everyone else. */
export function AudienceSquares({ audience, teams, size }: { audience: Audience | null; teams: readonly Team[]; size: 12 | 14 }) {
  if (!audience) return <span aria-hidden className={cn("shrink-0 rounded-[3px] border border-dashed border-border-focus", size === 12 ? "size-3" : "size-3.5")} />;
  const shown = audience.teamIds.map((id) => teams.find((team) => team.id === id)).filter((team): team is Team => Boolean(team)).slice(0, 3);
  return (
    <span className="flex shrink-0 gap-px">
      {shown.map((team) => (
        <TeamFolderSquare key={team.id} team={team} size={size} />
      ))}
    </span>
  );
}

/** The width of an audience's column in the rules grids. */
export const CELL = "w-[158px] shrink-0";
/** The width of Everyone else's column. */
export const DEFAULT_CELL = "w-[150px] shrink-0";

/** A column with no rule: hidden from everyone until someone sets it. */
export function NoRuleChip() {
  return (
    <span title="No rule yet: hidden from everyone" className="flex h-[18px] shrink-0 items-center rounded-sm border border-dashed border-border-focus px-1.5 text-2xs text-muted-foreground">
      No rule
    </span>
  );
}
