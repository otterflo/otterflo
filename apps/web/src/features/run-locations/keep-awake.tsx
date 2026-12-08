import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { HugeiconsIcon, Sun03Icon } from "@otterflo/ui/lib/icons";
import type { KeepAwake } from "./types";
import { KEEP_AWAKE_OPTIONS, keepAwakeLabel, keepAwakeNote } from "./words";

/*
 * "Keep this computer awake for runs" on D19's card (contracts/run-locations.md, "Keeping a Mac
 * awake"): the four values in plain words, "Keeping this computer awake" while the app holds its power
 * assertion, and what it can't do: closing the lid still puts it to sleep.
 */
export function KeepAwakeControl({
  value,
  keepingAwake,
  next,
  disabled,
  onChange,
}: {
  value: KeepAwake;
  /** The app holds its assertion now. */
  keepingAwake: boolean;
  /** The next place in the person's order, for the note. */
  next?: string | null;
  disabled?: boolean;
  onChange?: (value: KeepAwake) => void;
}) {
  return (
    <div className="flex flex-col gap-[5px]">
      <span className="text-xs text-muted-foreground">Keep this computer awake for runs</span>
      <Select value={value} items={Object.fromEntries(KEEP_AWAKE_OPTIONS.map((option) => [option.value, option.label]))} onValueChange={(next) => next && onChange?.(next as KeepAwake)} disabled={disabled || !onChange}>
        <SelectTrigger aria-label="Keep this computer awake for runs" className="h-[26px] w-fit min-w-[200px] rounded-sm text-[13px]">
          <SelectValue>{(current: KeepAwake) => keepAwakeLabel(current)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {KEEP_AWAKE_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {keepingAwake ? (
        <span className="flex items-center gap-1.5 text-xs font-medium text-success">
          <HugeiconsIcon icon={Sun03Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0" />
          Keeping this computer awake
        </span>
      ) : null}
      <span className="max-w-[260px] text-xs text-muted-foreground">{keepAwakeNote(next ?? null)}</span>
    </div>
  );
}
