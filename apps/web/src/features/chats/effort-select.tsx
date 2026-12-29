import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { EFFORTS, effortHints, effortLabels, isEffort, type Effort } from "@/lib/effort";

/*
 * Effort as a form row's select (contracts/model-routing.md, "Effort"): where a task run, a
 * routine or a settings screen picks its model. The message box has EffortChip instead. With
 * `defaultLabel`, an empty value means "the default" and can be picked back. With `labelId`, the
 * row's own label names it; without one, it is "Effort".
 */
export const DEFAULT_EFFORT_VALUE = "default";

export function EffortSelect({
  value,
  onChange,
  defaultLabel,
  disabled,
  labelId,
  className = "w-full",
}: {
  value: Effort | null;
  onChange: (effort: Effort | null) => void;
  /** "Workspace default": offered first, and shown while nothing is picked. Left out, a level is always picked. */
  defaultLabel?: string;
  disabled?: boolean;
  /** The id of the row's label, as SettingsRow's `labelId`: it names the select for screen readers. */
  labelId?: string;
  className?: string;
}) {
  const shown = value ?? (defaultLabel ? DEFAULT_EFFORT_VALUE : "medium");
  return (
    <Select
      value={shown}
      disabled={disabled}
      onValueChange={(next) => {
        if (next === DEFAULT_EFFORT_VALUE) onChange(null);
        else if (isEffort(next)) onChange(next);
      }}
    >
      <SelectTrigger className={className} {...(labelId ? { "aria-labelledby": labelId } : { "aria-label": "Effort" })}>
        <SelectValue>{(picked: string) => (isEffort(picked) ? effortLabels[picked] : (defaultLabel ?? effortLabels.medium))}</SelectValue>
      </SelectTrigger>
      <SelectContent className="w-max min-w-(--anchor-width) max-w-[min(420px,var(--available-width))]">
        {defaultLabel ? <SelectItem value={DEFAULT_EFFORT_VALUE}>{defaultLabel}</SelectItem> : null}
        {EFFORTS.map((level) => (
          <SelectItem key={level} value={level}>
            {effortLabels[level]}
            {effortHints[level] ? <span className="text-muted-foreground">· {effortHints[level]}</span> : null}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
