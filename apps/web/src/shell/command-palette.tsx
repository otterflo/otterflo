import { useState } from "react";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandHighlight,
  CommandHint,
  CommandInput,
  CommandItem,
  CommandList,
} from "@otterflo/ui/components/command";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import type { CommandEntry, CommandGroupResult, CommandRunEvent, CommandSource } from "./commands";

/**
 * The ⌘K palette (Paper board 04). Every registered command source adds groups; files come
 * first. Picking a row closes the palette and runs it.
 */
export function CommandPalette({
  sources,
  open,
  initialQuery,
  onOpenChange,
}: {
  sources: readonly CommandSource[];
  open: boolean;
  initialQuery: string;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search files, chats and people">
      {open ? <PaletteBody sources={sources} initialQuery={initialQuery} close={() => onOpenChange(false)} /> : null}
    </CommandDialog>
  );
}

function PaletteBody({
  sources,
  initialQuery,
  close,
}: {
  sources: readonly CommandSource[];
  initialQuery: string;
  close: () => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const platform = useKbdPlatform();

  // Each source is a hook. The registry list never changes at runtime, so the calls keep their order.
  // Sources that share a heading ("Actions") share its group, in the order they came.
  const groups: CommandGroupResult[] = [];
  for (const source of sources) {
    for (const group of source.useGroups(query)) {
      if (group.entries.length === 0) continue;
      const same = groups.findIndex((each) => each.heading === group.heading);
      if (same === -1) groups.push(group);
      else groups[same] = { ...groups[same]!, entries: [...groups[same]!.entries, ...group.entries] };
    }
  }

  const run = (entry: CommandEntry, event: CommandRunEvent) => {
    close();
    // Let the dialog hand focus back before the command moves it.
    queueMicrotask(() => entry.run(event));
  };

  return (
    <Command resetKey={query}>
      <CommandInput
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search files, chats and people"
        aria-label="Search files, chats and people"
      />
      <CommandList>
        {groups.length === 0 ? <CommandEmpty>Nothing matches “{query.trim()}”</CommandEmpty> : null}
        {groups.map((group) => (
          <CommandGroup key={group.heading} heading={group.heading}>
            {group.entries.map((entry) => (
              <CommandItem
                key={entry.id}
                value={entry.id}
                icon={entry.icon}
                meta={entry.meta}
                shortcut={entry.shortcut}
                onSelect={(event) => run(entry, event)}
              >
                <CommandHighlight text={entry.label} ranges={entry.highlight ?? []} />
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
      <CommandFooter>
        <CommandHint keys="↑↓">Move</CommandHint>
        <CommandHint keys={formatShortcut("enter", platform)}>Open</CommandHint>
        <CommandHint keys={formatShortcut("alt+enter", platform)}>Open to the side</CommandHint>
      </CommandFooter>
    </Command>
  );
}
