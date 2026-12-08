import { useNavigate, useSearch } from "@tanstack/react-router";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Kbd, ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { ArrowDown01Icon, Clock01Icon, HugeiconsIcon, Search01Icon, UserIcon } from "@otterflo/ui/lib/icons";
import { taskStatusLabels, type TaskStatus } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { AnswerPanel } from "./answer-panel";
import { answersApi, type AnswerSource } from "./answers-api";
import { isSearchable, SEARCH_KINDS, type SearchKind, type SearchResult, type TextPart } from "./api";
import { KIND_ICONS, ResultIcon } from "./kind-icon";
import { itemGroups } from "./result-items";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { useOpenResult } from "./open-result";
import { PreviewPane, type PreviewTarget } from "./preview-pane";
import { AUTO_ASK_MS, readsLikeQuestion } from "./question";
import { recentSearches, useRecentSearches } from "./recent";
import {
  changedLabel,
  flattenGroups,
  folderLabel,
  highlight,
  KIND_LABELS,
  KIND_SHORTCUTS,
  moveSelection,
  nextGroupStart,
  queryWords,
  resultKey,
  resultTitle,
  SEARCH_HOTKEY,
  SEARCH_INPUT_ID,
  showsSnippet,
  type ResultGroup,
  type SearchAddress,
} from "./search-state";
import { TeamStack, useSearchTeams } from "./teams";
import { useAnswer } from "./use-answer";
import { useSearchResults } from "./use-search";
import { windowDragRegion } from "@/shell/window-chrome";

/*
 * Search (W45, W140): files, tasks and chats the person may open, best match first, with
 * Otterflo's answer above them when the query reads like a question (or on ⌘↵), and the selected
 * result in the preview pane beside them. The box keeps the focus: ↑ ↓ move, ↵ opens, Tab jumps
 * to the next group, Esc stops a running answer, then clears. Everything shows each kind's best
 * matches in its own group; "Show all" (⌘1, ⌘2, ⌘3) opens one kind, which pages on. The address
 * (`/search?q=&kind=&team=`) follows the box a moment after typing stops. This module loads when
 * the page is first opened (./activity.tsx).
 */

/** How long typing rests before the address (and the search) follows. */
const DEBOUNCE_MS = 150;

export function SearchPage() {
  const address = useSearch({ strict: false }) as SearchAddress;
  const navigate = useNavigate();
  const { workspace } = useActiveWorkspace();
  const { teams, byId } = useSearchTeams();
  const open = useOpenResult();

  const urlQ = address.q ?? "";
  const kind = address.kind ?? null;
  const team = address.team ?? null;
  const teamName = team ? (byId.get(team)?.name ?? "this team") : null;

  // The box, and the address it was last written to: a new address from elsewhere (a recent
  // search, Back) replaces what is typed.
  const [draft, setDraft] = useState(urlQ);
  const written = useRef(urlQ);
  useEffect(() => {
    if (urlQ === written.current) return;
    written.current = urlQ;
    setDraft(urlQ);
  }, [urlQ]);
  useEffect(() => {
    const next = draft.trim() ? draft : "";
    if (next === written.current) return;
    const timer = setTimeout(() => {
      written.current = next;
      void navigate({ ...at.search(), search: (previous: SearchAddress) => ({ ...previous, q: next || undefined, ask: undefined }), replace: true });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [draft, navigate]);

  const searched = useSearchResults(workspace.id, urlQ, kind, team);
  // Items, not their insides: a design as the design, a project.md as its project (./result-items.ts).
  const itemTree = useTreeState();
  const view = useMemo(() => ({ ...searched, groups: itemGroups(searched.groups, itemTree, urlQ) }), [searched, itemTree, urlQ]);
  const { rows, groupStarts } = flattenGroups(view.groups);
  const words = queryWords(urlQ);

  // The answer (contracts/search.md, "Answers"): asked on its own when the query reads like a
  // question, a moment after typing stops; ⌘↵ asks for any query. A new query cancels it.
  const answer = useAnswer(workspace.id, { kind, team });
  const { ask, clear: clearAnswer } = answer;
  const answeredQuery = answer.thread.query;
  const asked = useRef<string | null>(null);
  useEffect(() => {
    const question = draft.trim();
    if (answeredQuery !== null && question !== answeredQuery) clearAnswer();
    if (!question || !readsLikeQuestion(question) || question === asked.current) return;
    const timer = setTimeout(() => {
      asked.current = question;
      ask(question);
    }, AUTO_ASK_MS);
    return () => clearTimeout(timer);
  }, [draft, answeredQuery, ask, clearAnswer]);
  // The filters narrow the sources too: asking again with them.
  const filters = `${kind ?? ""}|${team ?? ""}`;
  const askedFilters = useRef(filters);
  useEffect(() => {
    if (askedFilters.current === filters) return;
    askedFilters.current = filters;
    if (answeredQuery) ask(answeredQuery);
  }, [filters, answeredQuery, ask]);
  const askNow = useCallback(
    (question: string) => {
      const trimmed = question.trim();
      if (!isSearchable(trimmed)) return;
      asked.current = trimmed;
      ask(trimmed);
    },
    [ask],
  );
  // "Ask about …, with sources" in ⌘K arrives with `ask=1`: asked once, then the flag goes.
  useEffect(() => {
    if (!address.ask || !urlQ.trim()) return;
    askNow(urlQ);
    void navigate({ ...at.search(), search: (previous: SearchAddress) => ({ ...previous, ask: undefined }), replace: true });
  }, [address.ask, urlQ, askNow, navigate]);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const found = selectedKey ? rows.findIndex((row) => resultKey(row) === selectedKey) : -1;
  const selected = found >= 0 ? found : rows.length ? 0 : -1;
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected < 0) return;
    listRef.current?.querySelector(`#${CSS.escape(rowId(selected))}`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  // The preview: a chip's source while one is picked, else the selected result.
  const [source, setSource] = useState<AnswerSource | null>(null);
  const select = (key: string | null) => {
    setSource(null);
    setSelectedKey(key);
  };
  const selectedRow = selected >= 0 ? (rows[selected] ?? null) : null;
  const previewTarget: PreviewTarget | null = source ? { kind: "source", source } : selectedRow ? { kind: "result", result: selectedRow } : null;
  useEffect(() => setSource(null), [answeredQuery]);

  const go = (next: SearchAddress) => void navigate({ ...at.search(), search: { q: urlQ || undefined, ...next } });
  const setKind = (next: SearchKind | null) => go({ kind: next ?? undefined, team: team ?? undefined });
  const setTeam = (next: string | null) => go({ kind: kind ?? undefined, team: next ?? undefined });

  const openResult = (result: SearchResult) => {
    recentSearches(workspace.id).add(urlQ);
    open(result);
  };
  const openSource = (picked: AnswerSource) => {
    if (picked.kind === "person") return;
    recentSearches(workspace.id).add(urlQ);
    open({ kind: picked.kind, title: picked.title, path: picked.path, nodeId: picked.nodeId, taskId: picked.taskId, chatId: picked.chatId } as SearchResult);
  };

  const [opening, setOpening] = useState(false);
  const openAsChat = async () => {
    const last = [...answer.thread.turns].reverse().find((turn) => turn.status === "done" && turn.answerId);
    if (!last?.answerId) return;
    setOpening(true);
    try {
      const { chatId } = await answersApi.openAsChat(workspace.id, last.answerId);
      void navigate(at.chat({ id: chatId, title: answer.thread.turns[0]?.question ?? null }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The answer couldn't open as a chat.");
    } finally {
      setOpening(false);
    }
  };

  const clear = () => {
    setDraft("");
    document.getElementById(SEARCH_INPUT_ID)?.focus();
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key === "Enter") {
      // ⌘↵ (Ctrl ↵ elsewhere): ask, whatever the query reads like.
      event.preventDefault();
      askNow(draft);
    } else if (plain && !event.shiftKey && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      const next = moveSelection(selected, event.key === "ArrowDown" ? 1 : -1, rows.length);
      select(next >= 0 ? resultKey(rows[next]!) : null);
    } else if (plain && event.key === "Tab" && groupStarts.length > 1) {
      event.preventDefault();
      const next = nextGroupStart(selected, groupStarts, rows.length, event.shiftKey);
      select(next >= 0 ? resultKey(rows[next]!) : null);
    } else if (plain && !event.shiftKey && event.key === "Enter") {
      event.preventDefault();
      const result = rows[selected];
      if (result) openResult(result);
    }
  };

  const typing = draft.trim() !== urlQ.trim();
  const activeId = selected >= 0 ? rowId(selected) : undefined;
  const hasAnswer = answer.thread.turns.length > 0 || answer.thread.notice !== null;

  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <header {...windowDragRegion()} className="flex shrink-0 flex-col gap-2.5 border-b border-border px-6 pt-3.5 pb-3">
        <div className="flex h-10 shrink-0 items-center gap-2.5 rounded-lg border border-border bg-background pr-2 pl-3 transition-colors focus-within:border-border-focus">
          <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} aria-hidden className="size-4.5 shrink-0 text-foreground" />
          <input
            id={SEARCH_INPUT_ID}
            autoFocus
            role="combobox"
            aria-label="Search files, tasks and chats, or ask a question"
            aria-expanded={rows.length > 0}
            aria-controls="search-results"
            aria-activedescendant={activeId}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
            maxLength={200}
            placeholder="Search files, tasks and chats, or ask a question"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            className="h-full min-w-0 flex-1 bg-transparent text-md text-foreground outline-none placeholder:text-muted-foreground"
          />
          {draft ? (
            // While an answer runs, Esc stops it (its Stop button); then Esc clears.
            <Button variant="ghost" size="sm" shortcut={answer.running ? undefined : "escape"} onClick={clear}>
              Clear
            </Button>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5">
          <KindPill kind={kind} onChange={setKind} />
          <TeamPill team={team} teams={teams} onChange={setTeam} />
          <span className="flex-1" />
          <span className="text-xs text-muted-foreground">Best match</span>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <div
          ref={listRef}
          id="search-results"
          role="listbox"
          aria-label="Results"
          className="flex min-h-0 min-w-0 flex-1 flex-col gap-3.5 overflow-y-auto px-4 py-3 lg:max-w-[720px] lg:min-w-[440px] lg:flex-[0_1_46%]"
        >
          {hasAnswer ? (
            <AnswerPanel
              thread={answer.thread}
              running={answer.running}
              selected={source}
              opening={opening}
              onSelectSource={setSource}
              onStop={answer.stop}
              onFollowUp={answer.followUp}
              onOpenAsChat={() => void openAsChat()}
            />
          ) : null}
          {view.idle ? (
            hasAnswer ? null : <Prompt typed={urlQ.trim().length > 0} workspaceId={workspace.id} onPick={(query) => go({ q: query, kind: kind ?? undefined, team: team ?? undefined })} />
          ) : view.loading && rows.length === 0 ? (
            <LoadingRows />
          ) : view.error && rows.length === 0 ? (
            <p className="px-2.5 py-2 text-sm text-destructive">{view.error instanceof Error ? view.error.message : "Search didn't answer. Try again."}</p>
          ) : rows.length === 0 ? (
            typing || hasAnswer ? null : (
              <NoResults
                q={urlQ.trim()}
                kind={kind}
                teamName={teamName}
                onSearchAllTeams={team ? () => setTeam(null) : null}
                onSearchEverything={kind && !team ? () => setKind(null) : null}
              />
            )
          ) : (
            view.groups.map((group, groupIndex) => (
              <Group
                key={group.kind}
                group={group}
                single={kind !== null}
                onShowAll={() => setKind(group.kind)}
                footer={
                  kind !== null && view.hasMore ? (
                    <Button variant="outline" size="sm" className="mt-1 ml-2.5 self-start" loading={view.loadingMore} onClick={view.loadMore}>
                      Load more
                    </Button>
                  ) : null
                }
              >
                {group.results.map((result, index) => {
                  const position = (groupStarts[groupIndex] ?? 0) + index;
                  return (
                    <ResultRow
                      key={resultKey(result)}
                      id={rowId(position)}
                      result={result}
                      words={words}
                      team={result.teamId ? (byId.get(result.teamId) ?? null) : null}
                      selected={position === selected && !source}
                      onSelect={() => select(resultKey(result))}
                      onOpen={() => openResult(result)}
                    />
                  );
                })}
              </Group>
            ))
          )}
        </div>
        <aside aria-label="Preview" className="hidden min-h-0 min-w-0 flex-1 border-l border-border lg:flex">
          <PreviewPane
            target={previewTarget}
            teamsById={byId}
            canOpen={!!previewTarget && !(previewTarget.kind === "source" && previewTarget.source.kind === "person")}
            onOpen={() => {
              if (!previewTarget) return;
              if (previewTarget.kind === "result") openResult(previewTarget.result);
              else openSource(previewTarget.source);
            }}
          />
        </aside>
      </div>

      <footer className="flex h-9 shrink-0 items-center gap-4 overflow-hidden border-t border-border bg-sidebar px-6">
        <KeyHint keys={["↑", "↓"]}>Move</KeyHint>
        <KeyHint keys={["↵"]}>Open</KeyHint>
        <KeyHint keys={["mod+enter"]} format>
          Ask
        </KeyHint>
        <KeyHint keys={["Tab"]}>Next group</KeyHint>
        <KeyHint keys={[SEARCH_HOTKEY]} format>
          Search from anywhere
        </KeyHint>
        <span className="flex-1" />
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={UserIcon} strokeWidth={2} aria-hidden className="size-3.25" />
          Only what you can open
        </span>
      </footer>
    </ShortcutScope>
  );
}

const rowId = (position: number) => `search-result-${position}`;

/** The kind pill: Everything, Files, Chats or Tasks. */
function KindPill({ kind, onChange }: { kind: SearchKind | null; onChange: (kind: SearchKind | null) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<PillButton />}>
        <HugeiconsIcon icon={KIND_ICONS[kind ?? "all"]} strokeWidth={2} aria-hidden className="size-3.25 text-foreground" />
        <span>{kind ? KIND_LABELS[kind] : "Everything"}</span>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className="size-3 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-44">
        <DropdownMenuRadioGroup value={kind ?? "all"} onValueChange={(value: string) => onChange(value === "all" ? null : (value as SearchKind))}>
          <DropdownMenuRadioItem value="all">
            <HugeiconsIcon icon={KIND_ICONS.all} strokeWidth={1.5} />
            Everything
          </DropdownMenuRadioItem>
          {SEARCH_KINDS.map((each) => (
            <DropdownMenuRadioItem key={each} value={each}>
              <HugeiconsIcon icon={KIND_ICONS[each]} strokeWidth={1.5} />
              {KIND_LABELS[each]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The team pill: all the person's teams, or one of them. A team leaves chats out. */
function TeamPill({ team, teams, onChange }: { team: string | null; teams: readonly Team[]; onChange: (team: string | null) => void }) {
  const current = team ? teams.find((each) => each.id === team) : undefined;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<PillButton />}>
        {current ? <TeamFolderSquare team={current} size={12} plain /> : <TeamStack teams={teams} />}
        <span className="max-w-40 truncate">{current ? current.name : team ? "One teamspace" : "All your teamspaces"}</span>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className="size-3 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-52">
        <DropdownMenuRadioGroup value={team ?? "all"} onValueChange={(value: string) => onChange(value === "all" ? null : value)}>
          <DropdownMenuRadioItem value="all">All your teamspaces</DropdownMenuRadioItem>
          {teams.map((each) => (
            <DropdownMenuRadioItem key={each.id} value={each.id}>
              <TeamFolderSquare team={each} size={12} plain />
              <span className="truncate">{each.name}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A 26 filter pill on the muted ground; open or focused, its border darkens. */
function PillButton(props: ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...props}
      className="flex h-6.5 shrink-0 items-center gap-1.5 rounded-md border border-border bg-muted pr-1.5 pl-2 text-xs font-medium text-foreground transition-colors outline-none hover:bg-accent focus-visible:border-border-focus focus-visible:bg-accent aria-expanded:bg-accent"
    />
  );
}

function Group({
  group,
  single,
  onShowAll,
  footer,
  children,
}: {
  group: ResultGroup;
  single: boolean;
  onShowAll: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section role="group" aria-label={KIND_LABELS[group.kind]} className="flex flex-col gap-0.5">
      <div className="flex h-6.5 shrink-0 items-center gap-2 px-2.5">
        <h2 className="text-xs font-semibold text-foreground">{KIND_LABELS[group.kind]}</h2>
        <span className="flex-1" />
        {!single && group.more ? (
          <Button variant="link" size="sm" shortcut={KIND_SHORTCUTS[group.kind]} onClick={onShowAll} className="h-5 px-0 hover:no-underline">
            Show all
          </Button>
        ) : null}
      </div>
      {children}
      {footer}
    </section>
  );
}

/** Text in parts: the matched words semibold in the link color. Never HTML. */
function Parts({ parts }: { parts: readonly TextPart[] }) {
  return (
    <>
      {parts.map((part, index) =>
        part.hit ? (
          <span key={index} className="font-semibold text-link">
            {part.text}
          </span>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}

/** Where a result is: a file's folders, or a task's team and status. Chats are in no team. */
function placeOf(result: SearchResult, team: Team | null): string {
  if (result.kind === "task") {
    const status = result.status && result.status in taskStatusLabels ? taskStatusLabels[result.status as TaskStatus] : null;
    return [team?.name ?? folderLabel(result.path).split(" / ")[0], status].filter(Boolean).join(" · ");
  }
  if (result.kind === "file") return folderLabel(result.path);
  return "Chat";
}

function ResultRow({
  id,
  result,
  words,
  team,
  selected,
  onSelect,
  onOpen,
}: {
  id: string;
  result: SearchResult;
  words: readonly string[];
  team: Team | null;
  selected: boolean;
  onSelect: () => void;
  onOpen: () => void;
}) {
  const title = highlight(resultTitle(result), words);
  const place = placeOf(result, team);
  const changed = changedLabel(result.updatedAt);
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      onMouseDown={(event) => event.preventDefault()}
      onMouseMove={selected ? undefined : onSelect}
      onClick={onOpen}
      className={cn("flex shrink-0 cursor-default items-start gap-2.5 rounded-md px-2.5 py-2", selected ? "bg-muted" : "hover:bg-muted/60")}
    >
      <ResultIcon result={result} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate text-sm font-medium text-foreground">
            {result.kind === "task" && result.taskId ? <span className="mr-1.5 font-normal text-muted-foreground">{result.taskId}</span> : null}
            <Parts parts={title} />
          </span>
          {team ? <TeamFolderSquare team={team} size={12} plain /> : null}
          {place ? <span className="min-w-0 shrink-[2] truncate text-xs text-muted-foreground">{place}</span> : null}
        </div>
        {showsSnippet(result) ? (
          <p className="truncate text-xs leading-[17px] text-muted-foreground">
            <Parts parts={result.snippet} />
          </p>
        ) : null}
      </div>
      <span className="flex shrink-0 items-center gap-2">
        {changed ? <span className="text-xs text-muted-foreground">{changed}</span> : null}
        {selected ? (
          <span className="flex h-5 items-center gap-1 rounded-[5px] border border-border bg-background pr-1 pl-1.5 text-2xs font-medium text-foreground">
            Open
            <span className="text-muted-foreground">↵</span>
          </span>
        ) : null}
      </span>
    </div>
  );
}

function KeyHint({ keys, format = false, children }: { keys: readonly string[]; format?: boolean; children: ReactNode }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span className="flex gap-0.75">
        {keys.map((key) =>
          format ? (
            <Kbd key={key} keys={key} className="bg-background text-foreground" />
          ) : (
            <Kbd key={key} className="bg-background text-foreground">
              {key}
            </Kbd>
          ),
        )}
      </span>
      {children}
    </span>
  );
}

/**
 * Before a search: what the page finds, or why it can't search what was typed; and the person's
 * recent searches on this device (once the side panel's, which Search no longer has).
 */
function Prompt({ typed, workspaceId, onPick }: { typed: boolean; workspaceId: string; onPick: (query: string) => void }) {
  const recent = useRecentSearches(workspaceId);
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 pb-18 text-center">
      <div className="flex flex-col items-center gap-1">
        <p className="text-sm font-medium text-foreground">{typed ? "Type a word or a number" : "Search files, tasks and chats"}</p>
        <p className="text-xs text-muted-foreground">
          {typed ? "Search looks for words: punctuation on its own finds nothing." : "Words match as you type them. Ask a question, and Otterflo answers from what you can open."}
        </p>
      </div>
      {!typed && recent.length ? (
        <div className="flex w-72 flex-col gap-0.5 text-left" aria-label="Recent searches">
          <p className="px-2 pb-1 text-xs font-medium text-muted-foreground">Recent</p>
          {recent.map((query) => (
            <button
              key={query}
              type="button"
              onClick={() => onPick(query)}
              className="flex h-7 items-center gap-2 rounded-md px-2 text-sm text-foreground outline-none hover:bg-muted focus-visible:bg-muted"
            >
              <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{query}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function LoadingRows() {
  return (
    <div aria-hidden className="flex flex-col gap-0.5">
      {Array.from({ length: 5 }, (_, index) => (
        <div key={index} className="flex items-start gap-2.5 px-2.5 py-2">
          <Skeleton className="size-4 rounded-[4px]" />
          <div className="flex flex-1 flex-col gap-1.5 pt-0.5">
            <Skeleton className="h-2.5 w-56" />
            <Skeleton className="h-2.5 w-96 max-w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** W45's empty state: what matched nothing, where, and where else to look. */
function NoResults({
  q,
  kind,
  teamName,
  onSearchAllTeams,
  onSearchEverything,
}: {
  q: string;
  kind: SearchKind | null;
  teamName: string | null;
  onSearchAllTeams: (() => void) | null;
  onSearchEverything: (() => void) | null;
}) {
  const what = kind ? `No ${KIND_LABELS[kind].toLowerCase()}` : "Nothing";
  const where = teamName ? ` in ${teamName}` : "";
  const verb = kind ? "match" : "matches";
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 pb-18 text-center">
      <EmptyMark />
      <div className="flex flex-col items-center gap-1">
        <p className="text-md font-semibold text-foreground">
          {what}
          {where} {verb} “{q}”
        </p>
        <p className="text-sm text-muted-foreground">Fewer words also find more.</p>
      </div>
      {onSearchAllTeams ? (
        <Button size="lg" shortcut="enter" onClick={onSearchAllTeams}>
          Search all your teams
        </Button>
      ) : onSearchEverything ? (
        <Button size="lg" shortcut="enter" onClick={onSearchEverything}>
          Search everything
        </Button>
      ) : null}
    </div>
  );
}

/** A page of lines with a magnifier over it (W45): drawn, never a picture. */
function EmptyMark() {
  return (
    <span aria-hidden className="relative block h-18 w-24 shrink-0">
      <span className="absolute top-2.5 left-1 h-13 w-15 rounded-xl border border-border bg-muted" />
      <span className="absolute top-5.5 left-3.5 h-1 w-7 rounded-[2px] bg-border" />
      <span className="absolute top-8 left-3.5 h-1 w-9.5 rounded-[2px] bg-border" />
      <span className="absolute top-10.5 left-3.5 h-1 w-5 rounded-[2px] bg-border" />
      <span className="absolute top-5 left-11.5 flex size-11 items-center justify-center rounded-full border border-border-focus bg-background">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" className="text-foreground">
          <path d="M17 17L21 21" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
          <path d="M19 11C19 6.58 15.42 3 11 3C6.58 3 3 6.58 3 11C3 15.42 6.58 19 11 19C15.42 19 19 15.42 19 11Z" stroke="currentColor" strokeWidth="1.75" />
          <path d="M8.5 11H13.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
        </svg>
      </span>
    </span>
  );
}
