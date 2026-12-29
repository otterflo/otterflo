import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Tag } from "@otterflo/ui/components/tag";
import { Sun03Icon } from "@otterflo/ui/lib/icons";
import { SettingsRow } from "@/features/settings/settings-page";
import type { KeepAwake } from "./types";
import { KEEP_AWAKE_OPTIONS, keepAwakeLabel, keepAwakeNote } from "./words";

/*
 * "Keep this computer awake for runs", a row of D19's card (contracts/run-locations.md, "Keeping a Mac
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
    <SettingsRow
      label="Keep this computer awake for runs"
      description={
        <>
          {keepAwakeNote(next ?? null)}
          {keepingAwake ? (
            <Tag tone="green" icon={Sun03Icon} className="my-1 flex w-fit">
              Keeping this computer awake
            </Tag>
          ) : null}
        </>
      }
    >
      <Select value={value} items={Object.fromEntries(KEEP_AWAKE_OPTIONS.map((option) => [option.value, option.label]))} onValueChange={(next) => next && onChange?.(next as KeepAwake)} disabled={disabled || !onChange}>
        <SelectTrigger aria-label="Keep this computer awake for runs" className="w-full">
          <SelectValue>{(current: KeepAwake) => <span className="truncate">{keepAwakeLabel(current)}</span>}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {KEEP_AWAKE_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingsRow>
  );
}
