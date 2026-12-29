import { useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { formatDay, todayIso } from "./format";

/*
 * Picking a day, for a task's due date and a project's target: the near days by name, any other one
 * typed or taken from the calendar, and none.
 */

/** The day `days` after today, in the person's own calendar. */
const dayFrom = (now: Date, days: number) => todayIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));

/** The near days, with the day each is. A Monday's "Next Monday" is a week away. */
export const nearDays = (now: Date): { label: string; day: string }[] => [
  { label: "Today", day: dayFrom(now, 0) },
  { label: "Tomorrow", day: dayFrom(now, 1) },
  { label: "Next Monday", day: dayFrom(now, ((8 - now.getDay()) % 7) || 7) },
  { label: "In a week", day: dayFrom(now, 7) },
];

/** A whole date. A year that is still being typed reads as 0002, 0020 or 0202. */
export const isWholeDay = (value: string): boolean => /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value);

export function DateMenu({
  value,
  onPick,
  trigger,
  disabled,
  label = "Pick a date",
}: {
  /** YYYY-MM-DD. */
  value: string | null;
  onPick: (day: string | null) => void;
  /** The button it opens from. */
  trigger: ReactElement;
  disabled?: boolean;
  /** What the field is called to a screen reader. */
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const pick = (day: string | null) => {
    setOpen(false);
    if (day !== value) onPick(day);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger disabled={disabled} render={trigger} />
      <PopoverContent align="start" className="w-56 gap-0.5 p-1">
        {nearDays(new Date()).map(({ label: name, day }) => (
          <button
            key={name}
            type="button"
            className="flex h-[30px] items-center justify-between rounded-sm px-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent"
            onClick={() => pick(day)}
          >
            {name}
            <span className="text-xs text-muted-foreground">{formatDay(day)}</span>
          </button>
        ))}
        <div className="mt-0.5 border-t border-border px-0.5 pt-1.5 pb-0.5">
          <DayField value={value} label={label} onDone={pick} />
        </div>
        {value ? (
          <Button variant="ghost" size="sm" className="mt-0.5 justify-start" onClick={() => pick(null)}>
            Clear the date
          </Button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/**
 * The field for any day. A day taken from the calendar counts at once. A typed one counts with ↵ or when
 * the field is left: the browser tells of a whole date after the first digit of its year.
 */
function DayField({ value, label, onDone }: { value: string | null; label: string; onDone: (day: string) => void }) {
  const typed = useRef<string | null>(null);
  const typing = useRef(false);
  const done = () => {
    const day = typed.current;
    typed.current = null;
    if (day && isWholeDay(day)) onDone(day);
  };
  return (
    <Input
      type="date"
      aria-label={label}
      defaultValue={value ?? ""}
      onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === "Enter") {
          event.preventDefault();
          done();
        } else if (event.key === "Escape") typed.current = null;
        else if (event.key !== "Tab") typing.current = true;
      }}
      onPointerDown={() => {
        typing.current = false;
      }}
      onChange={(event) => {
        typed.current = event.target.value;
        if (!typing.current) done();
      }}
      onBlur={done}
    />
  );
}
