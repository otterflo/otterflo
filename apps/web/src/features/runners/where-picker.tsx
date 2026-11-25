import { DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@otterflo/ui/components/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { HugeiconsIcon, InformationCircleIcon, Tick02Icon, UnavailableIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { CloudMark, RunnerMark } from "./runner-mark";
import type { Where } from "./types";
import { modelHint, type WhereOption } from "./where";

/*
 * The "where" picker (W102), one component in three places: a group in the chat composer's agent
 * menu, a list in the task's Start menu, and a select in the routine editor. Each place is a row:
 * the cloud or the runner's mark, its name, its state ("online", "offline"), and, when it can't
 * take this run, why, under the name, with ⊘ at the right and the API's whole sentence on hover.
 * Members never get here: their only place is Otterflo cloud, so the picker isn't shown.
 */

/** Whether there is anything to pick: a runner besides the cloud. */
export const showsWhere = (options: readonly WhereOption[]) => options.some((option) => option.kind === "runner");

function Mark({ option }: { option: WhereOption }) {
  return option.runner && option.presence ? <RunnerMark name={option.name} presence={option.presence} /> : <CloudMark />;
}

function PresenceWord({ option }: { option: WhereOption }) {
  if (!option.presence || option.presence === "never") return null;
  return (
    <span className={cn("shrink-0 text-xs", option.presence === "online" && !option.reason ? "text-success" : "text-muted-foreground")}>
      {option.presence}
    </span>
  );
}

/** One place: mark, name and state on the first line, the reason (when there is one) under it. */
export function WhereOptionLabel({ option, selected = false }: { option: WhereOption; selected?: boolean }) {
  const off = Boolean(option.reason);
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2" title={option.reason?.full}>
      <Mark option={option} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className={cn("truncate", off ? "text-muted-foreground" : selected ? "font-medium text-tint-foreground" : "text-foreground")}>
            {option.name}
          </span>
          <PresenceWord option={option} />
        </span>
        {option.reason ? <span className="truncate text-xs leading-4 text-muted-foreground">{option.reason.short}</span> : null}
      </span>
      {option.reason ? <span className="sr-only">: {option.reason.full}</span> : null}
    </span>
  );
}

/** The composer's agent menu: a "Where" group of radio rows. */
export function WhereMenuGroup({
  options,
  value,
  onChange,
}: {
  options: readonly WhereOption[];
  value: Where;
  onChange: (where: Where) => void;
}) {
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>Where</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={value} onValueChange={(next) => onChange(next as Where)}>
        {options.map((option) => (
          <DropdownMenuRadioItem
            key={option.where}
            value={option.where}
            disabled={Boolean(option.reason)}
            className={cn(
              "gap-2",
              option.reason && "h-auto min-h-[26px] py-1 data-disabled:opacity-100",
              option.where === value && !option.reason && "bg-tint data-highlighted:bg-tint-hover",
            )}
          >
            <WhereOptionLabel option={option} selected={option.where === value} />
            {option.reason ? <BlockedIcon /> : null}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenuGroup>
  );
}

function BlockedIcon() {
  return <HugeiconsIcon icon={UnavailableIcon} strokeWidth={1.5} aria-hidden className="absolute right-2 size-3.5 text-muted-foreground" />;
}

/** The task's Start menu: a "Where" list, the picked place on the tint, and the model hint under it. */
export function WhereList({
  options,
  value,
  onChange,
  label = "Where",
}: {
  options: readonly WhereOption[];
  value: Where;
  onChange: (where: Where) => void;
  label?: string;
}) {
  const hint = modelHint(options);
  return (
    <div className="flex flex-col">
      <div className="flex h-7 shrink-0 items-center px-1.5 pt-1.5 text-xs font-medium text-muted-foreground">{label}</div>
      <div role="radiogroup" aria-label={label} className="flex flex-col gap-px">
        {options.map((option) => {
          const selected = option.where === value;
          return (
            <button
              key={option.where}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-disabled={option.reason ? true : undefined}
              onClick={() => !option.reason && onChange(option.where)}
              className={cn(
                "relative flex min-h-[26px] shrink-0 items-center gap-2 rounded-sm pr-8 pl-1.5 text-left text-sm outline-none transition-colors",
                option.reason ? "cursor-not-allowed py-1" : selected ? "bg-tint focus-visible:bg-tint-hover" : "hover:bg-accent focus-visible:bg-accent",
              )}
            >
              <WhereOptionLabel option={option} selected={selected} />
              {selected && !option.reason ? (
                <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="absolute right-2 size-3.5 text-tint-foreground" />
              ) : option.reason ? (
                <BlockedIcon />
              ) : null}
            </button>
          );
        })}
      </div>
      {hint ? (
        <p className="flex items-center gap-1.5 px-1.5 pt-1.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">{hint}</span>
        </p>
      ) : null}
    </div>
  );
}

/** The routine editor's "Runs on": a select whose list is the same rows. */
export function WhereSelect({
  options,
  value,
  onChange,
  className,
}: {
  options: readonly WhereOption[];
  value: Where;
  onChange: (where: Where) => void;
  className?: string;
}) {
  const items = Object.fromEntries(options.map((option) => [option.where, option.name]));
  const current = options.find((option) => option.where === value) ?? options[0];
  return (
    <Select value={value} items={items} onValueChange={(next) => next && onChange(next as Where)}>
      <SelectTrigger aria-label="Runs on" className={cn("w-full", className)}>
        <SelectValue>
          {() =>
            current ? (
              <span className="flex min-w-0 items-center gap-2">
                <Mark option={current} />
                <span className="truncate">{current.name}</span>
                <PresenceWord option={current} />
              </span>
            ) : null
          }
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem
            key={option.where}
            value={option.where}
            disabled={Boolean(option.reason)}
            className={cn(option.reason && "h-auto min-h-[26px] py-1 data-disabled:opacity-100")}
          >
            <WhereOptionLabel option={option} selected={option.where === value} />
            {option.reason ? <BlockedIcon /> : null}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
