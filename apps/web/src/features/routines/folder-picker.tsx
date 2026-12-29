import { useMemo, useState, type ReactNode } from "react";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@otterflo/ui/components/command";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@otterflo/ui/components/popover";
import { HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";

export interface FolderChoice {
  id: string;
  name: string;
  icon: ReactNode;
  /** Quiet beside its name: the team folder a project is in, or why it can't be picked. */
  note?: string;
  disabled?: boolean;
}

/** Picks one of the folders the person can open, with a field to find one. */
export function FolderPicker({
  label,
  chosen,
  choices,
  isWrong = false,
  onPick,
}: {
  /** What is being picked, for screen readers: "Folder". */
  label: string;
  chosen: string | null;
  choices: readonly FolderChoice[];
  isWrong?: boolean;
  onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const current = choices.find(({ id }) => id === chosen);
  const found = useMemo(() => {
    const words = query.trim().toLocaleLowerCase("en-US");
    return words ? choices.filter(({ name, note, disabled }) => `${name} ${disabled ? "" : (note ?? "")}`.toLocaleLowerCase("en-US").includes(words)) : choices;
  }, [choices, query]);
  const toggle = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery("");
  };
  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger
        render={
          <ChoiceButton icon={current?.icon} aria-label={`${label}: ${current?.name ?? "none"}`} aria-invalid={isWrong || undefined} className={cn(isWrong && "ring-1 ring-destructive")}>
            {current?.name ?? "Pick a folder"}
            {current?.note ? <span className="font-normal text-muted-foreground"> in {current.note}</span> : null}
          </ChoiceButton>
        }
      />
      <PopoverContent align="start" className="w-72 overflow-hidden p-0">
        <PopoverTitle className="sr-only">{label}</PopoverTitle>
        <Command resetKey={query} className="flex max-h-80 flex-col">
          <CommandInput autoFocus aria-label="Find a folder" placeholder="Find a folder" value={query} onChange={(event) => setQuery(event.target.value)} />
          <CommandList aria-label="Folders">
            {found.length ? null : <CommandEmpty>No folder by that name</CommandEmpty>}
            {found.map(({ id, name, icon, note, disabled }) => (
              <CommandItem
                key={id}
                value={id}
                icon={icon}
                disabled={disabled}
                meta={id === chosen ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-label="Chosen" className="size-4 text-foreground" /> : note}
                onSelect={() => {
                  onPick(id);
                  toggle(false);
                }}
              >
                {name}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
