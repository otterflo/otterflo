import { useState } from "react";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@otterflo/ui/components/command";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { tableLabel } from "./recommended";
import { RelationIcon } from "./source-bits";
import { tableId } from "./table-query";

/** More than this are found by typing. */
const LISTED = 200;

/** Which table of a database shows, and a list to search for another one. `value` can be one that isn't there. */
export function TablePicker({
  tables,
  value,
  onPick,
}: {
  tables: readonly { schema: string; name: string; kind: string }[];
  /** `schema.table`. */
  value: string | undefined;
  onPick: (table: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const found = needle ? tables.filter(({ schema, name }) => tableLabel(schema, name).toLowerCase().includes(needle)) : tables;
  const current = tables.find((table) => tableId(table) === value);
  const toggle = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery("");
  };
  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger
        render={
          <ChoiceButton icon={<RelationIcon kind={current?.kind} size={14} />} aria-label={`Table: ${current ? tableLabel(current.schema, current.name) : "none"}`}>
            {current ? tableLabel(current.schema, current.name) : "Pick a table"}
          </ChoiceButton>
        }
      />
      <PopoverContent align="start" className="w-80 max-w-(--available-width) gap-0 overflow-hidden p-0">
        <Command resetKey={query} className="flex max-h-80 flex-col">
          <CommandInput autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a table" aria-label="Find a table" />
          <CommandList aria-label="Tables">
            {found.length === 0 ? <CommandEmpty>No table has “{query.trim()}” in its name</CommandEmpty> : null}
            {found.slice(0, LISTED).map((table) => (
              <CommandItem
                key={tableId(table)}
                value={tableId(table)}
                icon={<RelationIcon kind={table.kind} size={14} />}
                meta={tableId(table) === value ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} role="img" aria-label="Shows now" className="size-4 text-foreground" /> : undefined}
                onSelect={() => {
                  toggle(false);
                  onPick(tableId(table));
                }}
              >
                {tableLabel(table.schema, table.name)}
              </CommandItem>
            ))}
            {found.length > LISTED ? <p className="px-2 py-1.5 text-xs text-muted-foreground">{(found.length - LISTED).toLocaleString("en-US")} more. Type to find them.</p> : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
