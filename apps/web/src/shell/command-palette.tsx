import { useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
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
import { cn } from "@otterflo/ui/lib/utils";
import {
  paletteGroups,
  type CommandEntry,
  type CommandGroupResult,
  type CommandRunEvent,
  type CommandSource,
  type PaletteFilters,
  type PaletteOpening,
  type PaletteSearch,
  type PaletteSearchView,
} from "./commands";

/**
 * The ⌘K palette (Paper board 04), and search since the Search page went (2026-12-08). Every
 * registered command source adds groups; files come first. `search` (features/search/palette.tsx)
 * adds the filter chips under the field, the results the API finds in files, tasks and chats,
 * Otterflo's answer above the rows and, in a wide window, a preview of the highlighted row beside
 * them; with the answer or the preview the palette takes its large size. With a filter on, only
 * search's rows show. Picking a row closes the palette and runs it (a `keepOpen` row runs in place).
 */
export function CommandPalette({
  sources,
  search,
  open,
  opening,
  onOpenChange,
}: {
  sources: readonly CommandSource[];
  search?: PaletteSearch;
  open: boolean;
  /** How it opened; a new object opens it afresh (what's typed, the filters, the answer). */
  opening: PaletteOpening;
  onOpenChange: (open: boolean) => void;
}) {
  const [large, setLarge] = useState(false);
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} size={open && large ? "large" : "default"} title="Search files, tasks and chats">
      {open ? (
        <PaletteBody key={paletteKey(opening)} sources={sources} search={search} opening={opening} onLarge={setLarge} close={() => onOpenChange(false)} />
      ) : null}
    </CommandDialog>
  );
}

const keys = new WeakMap<PaletteOpening, number>();
let nextKey = 0;
/** A key per opening, so opening it again starts afresh. */
function paletteKey(opening: PaletteOpening): number {
  let key = keys.get(opening);
  if (key === undefined) {
    key = ++nextKey;
    keys.set(opening, key);
  }
  return key;
}

const NO_SEARCH: PaletteSearch = {
  usePaletteSearch: (): PaletteSearchView => ({
    filters: null,
    answer: null,
    leading: [],
    groups: [],
    pending: false,
    empty: null,
    previewing: false,
    large: false,
    preview: () => null,
    escape: () => false,
    ran: () => undefined,
  }),
};

function PaletteBody({
  sources,
  search = NO_SEARCH,
  opening,
  onLarge,
  close,
}: {
  sources: readonly CommandSource[];
  search?: PaletteSearch;
  opening: PaletteOpening;
  onLarge: (large: boolean) => void;
  close: () => void;
}) {
  const [query, setQuery] = useState(opening.query);
  const [filters, setFilters] = useState<PaletteFilters>(opening.filters);
  const [activeId, setActiveId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const platform = useKbdPlatform();
  const filtered = filters.kind !== null || filters.team !== null;

  // Each source is a hook. The registry list never changes at runtime, so the calls keep their order.
  const fromSources = sources.map((source) => source.useGroups(query));
  const view = search.usePaletteSearch({
    query,
    setQuery: (next) => {
      setQuery(next);
      inputRef.current?.focus();
    },
    filters,
    setFilters: (next) => {
      setFilters(next);
      inputRef.current?.focus();
    },
    opening,
    close,
    run: (entry) => run(entry, { altKey: false, metaKey: false, ctrlKey: false, shiftKey: false }),
  });
  const groups: CommandGroupResult[] = paletteGroups({ leading: view.leading, sources: fromSources, results: view.groups, filters });
  const entries = groups.flatMap((group) => group.entries);
  const active = entries.find((entry) => entry.id === activeId) ?? null;

  useLayoutEffect(() => onLarge(view.large), [view.large, onLarge]);
  useLayoutEffect(() => () => onLarge(false), [onLarge]);

  const run = (entry: CommandEntry, event: CommandRunEvent) => {
    if (entry.keepOpen) {
      entry.run(event);
      inputRef.current?.focus();
      return;
    }
    view.ran(entry);
    close();
    // Let the dialog hand focus back before the command moves it.
    queueMicrotask(() => entry.run(event));
  };

  // Esc stops a running answer first; the next one closes.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    if (view.escape()) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  // Nothing to list: searching, nothing matched (said once there's no answer above), or what to type with a filter on.
  const empty = query.trim()
    ? view.pending
      ? "Searching…"
      : view.answer
        ? null
        : (view.empty ?? <>Nothing matches “{query.trim()}”</>)
    : filtered
      ? view.empty
      : null;

  return (
    <Command resetKey={`${query}|${filters.kind}|${filters.team}`} onActiveChange={setActiveId} onKeyDown={onKeyDown}>
      <CommandInput
        ref={inputRef}
        autoFocus
        value={query}
        maxLength={200}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search files, tasks and chats, or ask a question"
        aria-label="Search files, tasks and chats, or ask a question"
      />
      {view.filters}
      <div className="flex min-h-0 flex-1">
        <CommandList className={cn("flex flex-col", view.previewing && "w-[46%] max-w-[480px] min-w-[360px] shrink-0 border-r border-border")}>
          {view.answer}
          {groups.length === 0 && empty ? <CommandEmpty>{empty}</CommandEmpty> : null}
          {groups.map((group) => (
            <CommandGroup key={group.heading || "top"} heading={group.heading || undefined}>
              {group.entries.map((entry) => (
                <CommandItem
                  key={entry.id}
                  value={entry.id}
                  icon={entry.icon}
                  meta={entry.meta}
                  description={entry.description}
                  shortcut={entry.shortcut}
                  passive={entry.passive}
                  onSelect={(event) => run(entry, event)}
                >
                  <CommandHighlight text={entry.label} ranges={entry.highlight ?? []} />
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
        </CommandList>
        {view.previewing ? (
          <aside aria-label="Preview" className="flex min-h-0 min-w-0 flex-1 bg-background">
            {view.preview(active)}
          </aside>
        ) : null}
      </div>
      <CommandFooter>
        <CommandHint keys="↑↓">Move</CommandHint>
        <CommandHint keys={formatShortcut("enter", platform)}>Open</CommandHint>
        <CommandHint keys={formatShortcut("alt+enter", platform)}>Open to the side</CommandHint>
        {search !== NO_SEARCH ? <CommandHint keys={formatShortcut("shift+enter", platform)}>Ask</CommandHint> : null}
      </CommandFooter>
    </Command>
  );
}
