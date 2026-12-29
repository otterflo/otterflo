import { useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { CatchBoundary } from "@tanstack/react-router";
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
import { WorkingDots } from "@otterflo/ui/components/working-dots";
import { composing } from "@otterflo/ui/lib/composing";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { ChangeTags } from "@/features/changes/change-tags";
import { PanelError } from "@/features/side-panel/panel-state";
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
import { tryAgain } from "./page-code";

/**
 * The ⌘K palette, and search since the Search page went (2026-12-08). Every registered command source
 * adds groups; files come first. A row says what the thing's row in a list says: its icon, its name,
 * how it stands, its team folder and when it last changed. `search` (features/search/palette.tsx)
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
    note: null,
    foot: null,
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
  const found = entries.some((entry) => !entry.offer);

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
    if (event.key !== "Escape" || composing(event.nativeEvent)) return;
    if (view.escape()) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  // Nothing was found: searching, nothing matched (said once there's no answer above), or what to type with a filter on.
  const empty = found
    ? null
    : query.trim()
      ? view.pending
        ? "Searching…"
        : view.answer || view.note
          ? null
          : (view.empty ?? <>Nothing matches “{query.trim()}”</>)
      : filtered
        ? view.empty
        : null;

  const rows = (group: CommandGroupResult) => (
    <CommandGroup key={group.heading || "top"} heading={group.heading || undefined}>
      {group.entries.map((entry) => (
        <CommandItem
          key={entry.id}
          value={entry.id}
          icon={entry.icon}
          tags={entry.tags?.length ? <ChangeTags size="row" tags={entry.tags} /> : undefined}
          place={entry.place}
          time={entry.working ? <WorkingDots className="inline-block align-middle" /> : entry.time}
          title={entry.tip}
          meta={entry.meta}
          description={entry.description}
          hint={entry.hint}
          shortcut={entry.shortcut}
          tall={entry.tall}
          passive={entry.passive}
          onSelect={(event) => run(entry, event)}
        >
          <CommandHighlight text={entry.label} ranges={entry.highlight ?? []} />
        </CommandItem>
      ))}
    </CommandGroup>
  );

  return (
    <Command
      resetKey={`${query}|${filters.kind}|${filters.team}`}
      // While nothing is there but the offers to ask, ↵ waits for what search finds: typing a name fast and
      // pressing it is to open the thing, not to start a chat about it. A question is asked at once.
      waiting={view.pending && !found && entries[0]?.passive === true}
      onActiveChange={setActiveId}
      onKeyDown={onKeyDown}
    >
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
          {groups.filter((group) => !group.heading).map(rows)}
          {empty ? <CommandEmpty>{empty}</CommandEmpty> : null}
          {groups.filter((group) => group.heading).map(rows)}
        </CommandList>
        {view.previewing ? (
          <aside aria-label="Preview" className="flex min-h-0 min-w-0 flex-1 bg-background">
            <CatchBoundary getResetKey={() => active?.id} errorComponent={PreviewFailed}>
              {view.preview(active)}
            </CatchBoundary>
          </aside>
        ) : null}
      </div>
      {view.note}
      <CommandFooter>
        <CommandHint keys="↑↓">Move</CommandHint>
        <CommandHint keys={formatShortcut("enter", platform)}>Open</CommandHint>
        <CommandHint keys={formatShortcut("alt+enter", platform)}>Open to the side</CommandHint>
        {view.foot}
      </CommandFooter>
    </Command>
  );
}

/** The rows, and what they open, are there without it. */
function PreviewFailed() {
  return <PanelError what="the preview" onRetry={tryAgain} />;
}
