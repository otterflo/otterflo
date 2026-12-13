import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Separator } from "@otterflo/ui/components/separator";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { AgentSparkleIcon, ArrowDown01Icon, ArrowRight01Icon, Clock01Icon, HugeiconsIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { TeamFolderSquare } from "@/features/files/file-icon";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { NO_FILTERS, type CommandEntry, type CommandGroupResult, type PaletteFilters, type PaletteSearch, type PaletteSearchInput, type PaletteSearchView } from "@/shell/commands";
import { PanelGlyph } from "@/shell/layout-controls";
import { useOpenItem } from "@/shell/use-open-item";
import { AnswerPanel } from "./answer-panel";
import { answersApi, type AnswerSource } from "./answers-api";
import { isSearchable, SEARCH_KINDS, type SearchKind, type SearchResult, type TextPart } from "./api";
import { KIND_ICONS, ResultIcon } from "./kind-icon";
import { resultItem, useOpenResult } from "./open-result";
import {
  askEntry,
  asksOnItsOwn,
  emptyLine,
  filterKind,
  PREVIEW_MIN_WIDTH,
  previewShows,
  remembersQuery,
  resultEntryId,
  resultMeta,
  SEARCH_DEBOUNCE_MS,
  titleRanges,
  withKind,
  withTeam,
} from "./palette-rows";
import { PalettePreview, previewResult } from "./preview";
import type { PreviewTarget } from "./preview-pane";
import { AUTO_ASK_MS } from "./question";
import { recentSearches, useRecentSearches } from "./recent";
import { itemGroups } from "./result-items";
import { KIND_LABELS, queryWords, resultTitle, showsSnippet } from "./search-state";
import { TeamStack, useSearchTeams } from "./teams";
import { useAnswer } from "./use-answer";
import { useSearchResults } from "./use-search";

/*
 * Search in the ⌘K palette (W45, W140; the Search page until 2026-12-08). Under the field, chips
 * for a kind (Files, Chats, Tasks) and a teamspace, as the page's pills were, and the preview's
 * button in a wide window. While typing, the files, tasks and chats the API finds join the
 * palette's own groups, each with where it matched; with a filter on, they're all it shows
 * ("Load more" pages on). A question (or ⇧↵, or the Ask row) gets Otterflo's answer at the top,
 * its cited sources under it, and the results under that. With nothing typed: recent searches.
 */

const wideQuery = `(min-width: ${PREVIEW_MIN_WIDTH}px)`;

function subscribeWide(listener: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const media = window.matchMedia(wideQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}
const isWide = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(wideQuery).matches : false);

/** The window has room for the preview. */
function useWideWindow(): boolean {
  return useSyncExternalStore(subscribeWide, isWide, () => false);
}

/** The value once it has rested for `delayMs`. */
function useSettled(value: string, delayMs: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (value === settled) return;
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, settled, delayMs]);
  return settled;
}

/** A snippet's words, the matched ones in the text color. Never HTML. */
function Parts({ parts }: { parts: readonly TextPart[] }) {
  return (
    <>
      {parts.map((part, index) =>
        part.hit ? (
          <span key={index} className="font-medium text-foreground">
            {part.text}
          </span>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}

const icon = (glyph: IconSvgElement) => <HugeiconsIcon icon={glyph} strokeWidth={1.5} />;

function usePaletteSearch({ query, setQuery, filters, setFilters, opening, close, run }: PaletteSearchInput): PaletteSearchView {
  const { workspace } = useActiveWorkspace();
  const { teams, byId } = useSearchTeams();
  const openResult = useOpenResult();
  const opener = useOpenItem();
  const tree = useTreeState();
  const wide = useWideWindow();
  const recent = useRecentSearches(workspace.id);
  // The preview: as the person sets it (on from the start when the palette opened to search), else on with an answer.
  const [previewChoice, setPreviewChoice] = useState<boolean | null>(opening.search ? true : null);
  const kind = filterKind(filters);
  const team = filters.team;
  const filtered = kind !== null || team !== null;
  const teamName = team ? (byId.get(team)?.name ?? "this team folder") : null;
  const trimmed = query.trim();

  // What the API finds, once typing rests: files as items (a design as the design, ./result-items.ts).
  const settled = useSettled(trimmed, SEARCH_DEBOUNCE_MS);
  const searched = useSearchResults(workspace.id, settled, kind, team);
  const found = itemGroups(searched.groups, tree, settled);
  const words = queryWords(settled);

  // The answer (contracts/search.md, "Answers"): asked on its own when the query reads like a
  // question, a moment after typing stops; ⇧↵ or the Ask row asks for any query. A new query
  // cancels it, and the filters ask it again.
  const answer = useAnswer(workspace.id, { kind, team });
  const { ask, clear: clearAnswer } = answer;
  const answeredQuery = answer.thread.query;
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (answeredQuery !== null && trimmed !== answeredQuery) {
      clearAnswer();
      asked.current = null;
    }
    if (!asksOnItsOwn(trimmed, asked.current)) return;
    const timer = setTimeout(() => {
      asked.current = trimmed;
      ask(trimmed);
    }, AUTO_ASK_MS);
    return () => clearTimeout(timer);
  }, [trimmed, answeredQuery, ask, clearAnswer]);
  const filterKey = `${kind ?? ""}|${team ?? ""}`;
  const askedFilters = useRef(filterKey);
  useEffect(() => {
    if (askedFilters.current === filterKey) return;
    askedFilters.current = filterKey;
    if (answeredQuery) ask(answeredQuery);
  }, [filterKey, answeredQuery, ask]);
  const askNow = useCallback(
    (question: string) => {
      const q = question.trim();
      if (!isSearchable(q)) return;
      asked.current = q;
      ask(q);
    },
    [ask],
  );
  // An old "Ask about …" link (`/search?q=…&ask=1`): asked once, as the palette opens.
  const askedOnOpen = useRef(false);
  useEffect(() => {
    if (askedOnOpen.current || !opening.ask) return;
    askedOnOpen.current = true;
    askNow(opening.query);
  }, [opening, askNow]);

  const answering = answer.thread.turns.length > 0;
  const previewWanted = previewChoice ?? answering;
  const previewing = previewShows({ wide, query, wanted: previewWanted });

  // A citation picked: the preview shows its source until the highlight moves.
  const [picked, setPicked] = useState<{ source: AnswerSource; at: string | null } | null>(null);
  const highlighted = useRef<string | null>(null);
  useEffect(() => setPicked(null), [answeredQuery]);

  const remember = () => {
    if (isSearchable(trimmed)) recentSearches(workspace.id).add(trimmed);
  };
  const openSource = (source: AnswerSource) => {
    if (source.kind === "person") return;
    remember();
    close();
    queueMicrotask(() =>
      openResult({ kind: source.kind, title: source.title, path: source.path, nodeId: source.nodeId, taskId: source.taskId, chatId: source.chatId } as SearchResult),
    );
  };
  const pickSource = (source: AnswerSource) => {
    if (previewing) setPicked({ source, at: highlighted.current });
    else openSource(source);
  };

  const [openingChat, setOpening] = useState(false);
  const openAsChat = async () => {
    const last = [...answer.thread.turns].reverse().find((turn) => turn.status === "done" && turn.answerId);
    if (!last?.answerId) return;
    setOpening(true);
    try {
      const { chatId } = await answersApi.openAsChat(workspace.id, last.answerId);
      close();
      queueMicrotask(() => opener.open({ kind: "chat", chat: { id: chatId, title: answer.thread.turns[0]?.question ?? null } }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The answer couldn't open as a chat.");
    } finally {
      setOpening(false);
    }
  };

  // The rows the API found, by id, for their preview (the passage they matched).
  const results = new Map<string, SearchResult>();
  const resultEntry = (result: SearchResult): CommandEntry => {
    const id = resultEntryId(result);
    results.set(id, result);
    const title = resultTitle(result);
    const item = resultItem(result, tree);
    return {
      id,
      label: title,
      highlight: titleRanges(title, words),
      icon: <ResultIcon result={result} />,
      meta: resultMeta(result),
      description: showsSnippet(result) ? <Parts parts={result.snippet} /> : undefined,
      ...(item ? { opens: item } : {}),
      run: () => openResult(result),
    };
  };
  const showAll = (each: SearchKind): CommandEntry => ({
    id: `search:all:${each}`,
    label: `Show all ${KIND_LABELS[each].toLowerCase()}`,
    icon: icon(ArrowRight01Icon),
    keepOpen: true,
    run: () => setFilters(withKind(filters, each)),
  });
  const groups: CommandGroupResult[] = isSearchable(settled)
    ? found.map((group) => ({
        heading: KIND_LABELS[group.kind],
        entries: [
          ...group.results.map(resultEntry),
          ...(kind === null && group.more ? [showAll(group.kind)] : []),
          ...(kind !== null && searched.hasMore
            ? [{ id: "search:more", label: searched.loadingMore ? "Loading more…" : "Load more", icon: icon(ArrowDown01Icon), keepOpen: true, run: searched.loadMore }]
            : []),
        ],
      }))
    : [];

  const leading: CommandGroupResult[] = [];
  const askable = askEntry(trimmed, answeredQuery, askNow, <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={1.5} className="text-agent" />);
  if (askable) leading.push({ heading: "", entries: [askable] });
  if (!trimmed && recent.length) {
    leading.push({
      heading: "Recent searches",
      entries: recent.map((each) => ({ id: `recent:${each}`, label: each, icon: icon(Clock01Icon), keepOpen: true, run: () => setQuery(each) })),
    });
  }

  const hasAnswer = answering || answer.thread.notice !== null;
  const answerNode: ReactNode = hasAnswer ? (
    <div className="shrink-0 pb-1.5">
      <AnswerPanel
        thread={answer.thread}
        running={answer.running}
        selected={picked?.source ?? null}
        opening={openingChat}
        onSelectSource={pickSource}
        onStop={answer.stop}
        onFollowUp={answer.followUp}
        onOpenAsChat={() => void openAsChat()}
      />
    </div>
  ) : null;

  const empty = (
    <span className="flex flex-col items-center gap-2.5">
      <span>{emptyLine(trimmed, kind, teamName)}</span>
      {filtered && isSearchable(trimmed) ? (
        <Button variant="outline" size="sm" onClick={() => setFilters(NO_FILTERS)}>
          Search everything
        </Button>
      ) : null}
    </span>
  );

  return {
    filters: (
      <FilterBar
        filters={filters}
        onChange={setFilters}
        teams={teams}
        wide={wide}
        previewOn={previewWanted}
        onPreview={() => setPreviewChoice(!previewWanted)}
      />
    ),
    answer: answerNode,
    leading,
    groups,
    pending: isSearchable(trimmed) && (trimmed !== settled || searched.loading),
    empty,
    previewing,
    large: previewing || answering,
    preview: (entry) => {
      // The palette draws the preview for the highlighted row: noted, so a citation picked now previews until it moves.
      highlighted.current = entry?.id ?? null;
      const source = picked && picked.at === highlighted.current ? picked.source : null;
      const result = entry ? (results.get(entry.id) ?? (entry.opens ? previewResult(entry.opens, tree) : null)) : null;
      const target: PreviewTarget | null = source ? { kind: "source", source } : result ? { kind: "result", result } : null;
      return (
        <PalettePreview
          target={target}
          teamsById={byId}
          canOpen={target !== null && !(target.kind === "source" && target.source.kind === "person")}
          onOpen={() => {
            if (source) openSource(source);
            else if (entry) run(entry);
          }}
        />
      );
    },
    escape: () => {
      if (!answer.running) return false;
      answer.stop();
      return true;
    },
    ran: (entry) => {
      if (remembersQuery(entry, trimmed)) remember();
    },
  };
}

export const paletteSearch: PaletteSearch = { usePaletteSearch };

/** The chips under the palette's field: a kind, a teamspace, and the preview's button in a wide window. */
function FilterBar({
  filters,
  onChange,
  teams,
  wide,
  previewOn,
  onPreview,
}: {
  filters: PaletteFilters;
  onChange: (filters: PaletteFilters) => void;
  teams: readonly Team[];
  wide: boolean;
  previewOn: boolean;
  onPreview: () => void;
}) {
  const kind = filterKind(filters);
  const row = useRef<HTMLDivElement>(null);
  // A menu closes back into the field, so typing goes on.
  const field = () => row.current?.closest('[data-slot="command"]')?.querySelector<HTMLElement>('[data-slot="command-input"]') ?? true;
  return (
    <div ref={row} role="toolbar" aria-label="Filters" className="flex h-9 shrink-0 items-center gap-0.5 border-b border-border px-2">
      {([null, ...SEARCH_KINDS] as const).map((each) => {
        const on = kind === each;
        const chatsOff = each === "chat" && filters.team !== null;
        return (
          <Button
            key={each ?? "all"}
            variant="ghost"
            size="sm"
            aria-pressed={on}
            disabled={chatsOff}
            title={chatsOff ? "Chats aren't in a team folder" : undefined}
            // Clicking a chip leaves the cursor in the field.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onChange(withKind(filters, each))}
            className={cn("text-muted-foreground hover:text-foreground", on && "bg-tint text-tint-foreground hover:bg-tint hover:text-tint-foreground aria-pressed:bg-tint")}
          >
            <HugeiconsIcon icon={KIND_ICONS[each ?? "all"]} strokeWidth={1.75} data-icon="inline-start" aria-hidden />
            {each ? KIND_LABELS[each] : "Everything"}
          </Button>
        );
      })}
      <Separator orientation="vertical" className="mx-1.5 h-4 data-vertical:self-center" />
      <TeamChip team={filters.team} teams={teams} onChange={(team) => onChange(withTeam(filters, team))} finalFocus={field} />
      <span className="flex-1" />
      {wide ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-pressed={previewOn}
                aria-label={previewOn ? "Hide preview" : "Show preview"}
                onMouseDown={(event) => event.preventDefault()}
                onClick={onPreview}
              />
            }
          >
            <PanelGlyph place="right" on={previewOn} />
          </TooltipTrigger>
          <TooltipContent>{previewOn ? "Hide preview" : "Show preview"}</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}

/** The teamspace chip: all the person's teamspaces, or one of them. */
function TeamChip({
  team,
  teams,
  onChange,
  finalFocus,
}: {
  team: string | null;
  teams: readonly Team[];
  onChange: (team: string | null) => void;
  finalFocus: () => HTMLElement | true;
}) {
  const current = team ? teams.find((each) => each.id === team) : undefined;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className={cn("text-muted-foreground hover:text-foreground", team && "bg-tint text-tint-foreground hover:bg-tint hover:text-tint-foreground aria-expanded:bg-tint")}
          />
        }
      >
        {current ? <TeamFolderSquare team={current} size={12} plain /> : <TeamStack teams={teams} />}
        <span className="max-w-40 truncate">{current ? current.name : team ? "One team folder" : "All team folders"}</span>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className="size-3 opacity-70" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-56" finalFocus={finalFocus}>
        <DropdownMenuRadioGroup value={team ?? "all"} onValueChange={(value: string) => onChange(value === "all" ? null : value)}>
          <DropdownMenuRadioItem value="all" closeOnClick>
            All your team folders
          </DropdownMenuRadioItem>
          {teams.map((each) => (
            <DropdownMenuRadioItem key={each.id} value={each.id} closeOnClick>
              <TeamFolderSquare team={each} size={12} plain />
              <span className="truncate">{each.name}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
