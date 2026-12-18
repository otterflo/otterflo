import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Avatar, AvatarFallback, AvatarImage } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@otterflo/ui/components/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import {
  Alert02Icon,
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  Comment01Icon,
  DashedLineCircleIcon,
  ExclamationMarkIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  HugeiconsIcon,
  InformationCircleIcon,
  RadioButtonIcon,
  Search01Icon,
  SortingDownIcon,
  Tick02Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isPlainClick } from "@/lib/markdown/app-links";
import { useOpenItem } from "@/shell/use-open-item";
import { useConnectGithub, useGithubComingBack } from "../accounts";
import { isNotBuilt, isUnavailable } from "../api";
import { ExternalMark } from "../github-bits";
import { gitPreview } from "../git-preview";
import type { RepoMount } from "../types";
import { DEFAULT_PULL_FILTERS, pullListQuery, pullViewsQuery } from "./api";
import {
  CHECKS_LABEL,
  checksLane,
  countText,
  emptyText,
  filtered,
  initials,
  rangeText,
  reviewLane,
  rowWho,
  SORT_LABEL,
  STATE_LABEL,
  updatedText,
  viewLabel,
  VIEWS,
} from "./format";
import type { PullList, PullListChecks, PullListFallback, PullListFilters, PullListNote, PullListSort, PullListState, PullListView, PullRow, PullViewCounts } from "./types";

/*
 * The repo page's Pull requests tab (G12, contracts/github.md, "The repo page"): the filter bar,
 * the quick views with their counts, 25 rows a page in fixed lanes, and Previous and Next. One
 * request a page brings the rows and the Open and Closed counts; the quick views' counts come in
 * their own request. The bars and rows run the page's width; their insets sit 8px left of the
 * header's text (12px for the views' tinted chips), as G12 draws them.
 *
 * When GitHub refuses the list, the tab is never empty: the open pull requests in the same rows
 * (the lanes GitHub didn't give left empty) under a notice saying why, with GitHub's own words
 * under Details; the filters and views wait meanwhile. When the rows' checks can't be read, a
 * quiet line says so, and Checks failing and the Checks filter go.
 */

/** The bars' and rows' inset: the page's (px-8, xl:px-14) less 8px. */
const INSET = "px-6 xl:px-12";

export function PullListTab({ mount, filters, onFilters }: { mount: RepoMount; filters: PullListFilters; onFilters: (next: PullListFilters) => void }) {
  const { workspace } = useActiveWorkspace();
  // Connect GitHub starts here too (Needs your review): back from GitHub, the toast and a clean address.
  useGithubComingBack();
  const list = useQuery(pullListQuery(workspace.id, mount.id, filters));
  /** A change of filter starts again at the first page. */
  const change = (patch: Partial<PullListFilters>) => onFilters({ ...filters, cursor: null, ...patch });
  const data = list.data;
  const fallback = data?.fallback ?? null;
  const checksOff = Boolean(data?.checksUnavailable);
  // The quick views' counts: their own request, beside the rows; none while the list falls back.
  const counts = useQuery({ ...pullViewsQuery(workspace.id, mount.id, filters), enabled: !fallback });
  // Checks can't be read: Checks failing and the Checks filter go, so a picked one is let go.
  useEffect(() => {
    if (checksOff && (filters.view === "failing" || filters.checks)) onFilters({ ...filters, view: filters.view === "failing" ? "all" : filters.view, checks: null, cursor: null });
  }, [checksOff]);
  // While falling back, the bars show the open list they hold, and wait.
  const shown = fallback ? DEFAULT_PULL_FILTERS : filters;
  // Rows to page through: not while Needs your review waits for a GitHub account, nor the open list fallen back to.
  const paged = Boolean(data && !fallback && data.items.length > 0 && !(filters.view === "review" && data.viewer.login === null));
  return (
    <section aria-label="Pull requests" className="flex flex-col">
      <FilterBar mount={mount} filters={shown} data={data} disabled={Boolean(fallback)} checksOff={checksOff} onChange={change} />
      <QuickViews filters={shown} data={data} counts={fallback ? undefined : counts.data} disabled={Boolean(fallback)} checksOff={checksOff} onChange={change} />
      {fallback ? <FallbackNotice fallback={fallback} /> : data?.checksUnavailable ? <ChecksNote note={data.checksUnavailable} /> : null}
      {data ? (
        <PullRows mount={mount} list={data} filters={shown} onChange={change} stale={list.isPlaceholderData} />
      ) : list.isPending ? (
        <RowSkeletons />
      ) : (
        <p className={cn("py-6 text-sm", INSET, isUnavailable(list.error) || isNotBuilt(list.error) ? "text-muted-foreground" : "text-destructive")}>
          {list.error?.message ?? "The pull requests can't be read right now."}
        </p>
      )}
      {data && paged ? (
        <div className={cn("flex h-12 items-center gap-2", INSET)}>
          <span className="text-xs text-muted-foreground tabular-nums">{rangeText(data)}</span>
          <span className="flex-1" />
          <Button variant="outline" className="text-xs" disabled={!data.prevCursor} onClick={() => onFilters({ ...filters, cursor: data.prevCursor })}>
            <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={2} data-icon="inline-start" aria-hidden className="size-3" />
            Previous
          </Button>
          <Button variant="outline" className="text-xs" disabled={!data.nextCursor} onClick={() => onFilters({ ...filters, cursor: data.nextCursor })}>
            Next
            <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} data-icon="inline-end" aria-hidden className="size-3" />
          </Button>
        </div>
      ) : null}
    </section>
  );
}

// --- the filter bar ---------------------------------------------------------------------------------

function FilterBar({
  mount,
  filters,
  data,
  disabled,
  checksOff,
  onChange,
}: {
  mount: RepoMount;
  filters: PullListFilters;
  data: PullList | undefined;
  /** The list fell back: every control waits. */
  disabled: boolean;
  /** The rows' checks can't be read: no Checks filter. */
  checksOff: boolean;
  onChange: (patch: Partial<PullListFilters>) => void;
}) {
  return (
    <div className={cn("flex h-[52px] items-center gap-2", INSET)}>
      <Tabs value={filters.state} onValueChange={(value) => onChange({ state: value as PullListState })}>
        <TabsList aria-label="Open or closed">
          {(["open", "closed"] as const).map((state) => (
            <TabsTrigger key={state} value={state} disabled={disabled} className="gap-[5px] text-xs">
              <HugeiconsIcon
                icon={state === "open" ? GitPullRequestIcon : CheckmarkCircle02Icon}
                strokeWidth={2}
                aria-hidden
                className={cn("size-[13px]", state === "open" ? "text-success" : "")}
              />
              {STATE_LABEL[state]}
              {data?.counts[state] != null ? <span className="tabular-nums">{countText(data.counts[state]!)}</span> : null}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <AuthorMenu value={filters.author} rows={data?.items ?? []} disabled={disabled} onPick={(author) => onChange({ author })} />
      {checksOff ? null : (
        <DropdownMenu>
          <DropdownMenuTrigger disabled={disabled} render={<Button variant="ghost" className={cn("px-2 text-xs font-normal", filters.checks ? "text-foreground" : "text-muted-foreground")} />}>
            {filters.checks ? `Checks: ${CHECKS_LABEL[filters.checks]}` : "Checks"}
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} data-icon="inline-end" aria-hidden className="size-3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-44">
            <DropdownMenuRadioGroup value={filters.checks ?? "any"} onValueChange={(value) => onChange({ checks: value === "any" ? null : (value as PullListChecks) })}>
              <DropdownMenuRadioItem value="any">Any</DropdownMenuRadioItem>
              {(["passing", "failing", "running"] as const).map((checks) => (
                <DropdownMenuRadioItem key={checks} value={checks}>
                  {CHECKS_LABEL[checks]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <SearchBox key={mount.id} value={filters.q} disabled={disabled} onSearch={(q) => onChange({ q })} />
      <DropdownMenu>
        <DropdownMenuTrigger disabled={disabled} render={<Button variant="ghost" className="shrink-0 px-2 text-xs font-normal text-muted-foreground" />}>
          <HugeiconsIcon icon={SortingDownIcon} strokeWidth={1.75} data-icon="inline-start" aria-hidden className="size-3.5" />
          {SORT_LABEL[filters.sort]}
          <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} data-icon="inline-end" aria-hidden className="size-3" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuRadioGroup value={filters.sort} onValueChange={(value) => onChange({ sort: value as PullListSort })}>
            {(Object.keys(SORT_LABEL) as PullListSort[]).map((sort) => (
              <DropdownMenuRadioItem key={sort} value={sort}>
                {SORT_LABEL[sort]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** The search box: the list reads again 300ms after the typing stops, or at once on Enter. */
function SearchBox({ value, disabled, onSearch }: { value: string; disabled: boolean; onSearch: (q: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (text.trim() === value.trim()) return;
    const timer = setTimeout(() => onSearch(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <InputGroup className="min-w-0 flex-1">
      <InputGroupAddon>
        <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        value={text}
        disabled={disabled}
        maxLength={256}
        className="text-xs"
        placeholder="Search pull requests"
        aria-label="Search pull requests"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") onSearch(text.trim());
        }}
      />
    </InputGroup>
  );
}

/** A login as GitHub allows it. */
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

/** Author: anyone, the authors of the rows in view, or a login typed in. */
function AuthorMenu({ value, rows, disabled, onPick }: { value: string | null; rows: readonly PullRow[]; disabled: boolean; onPick: (author: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const authors = useMemo(() => {
    const seen = new Map<string, string>();
    for (const row of rows) if (row.author && row.author.kind === "person" && !seen.has(row.author.login.toLowerCase())) seen.set(row.author.login.toLowerCase(), row.author.login);
    if (value && !seen.has(value.toLowerCase())) seen.set(value.toLowerCase(), value);
    const names = new Map(rows.flatMap((row) => (row.author ? [[row.author.login.toLowerCase(), row.author.name] as const] : [])));
    return [...seen.values()].map((login) => ({ login, name: names.get(login.toLowerCase()) ?? null }));
  }, [rows, value]);
  const typed = query.trim().replace(/^@/, "");
  const shown = authors.filter((author) => `${author.login} ${author.name ?? ""}`.toLowerCase().includes(typed.toLowerCase()));
  const pick = (author: string | null) => {
    onPick(author);
    setOpen(false);
    setQuery("");
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger disabled={disabled} render={<Button variant="ghost" className={cn("px-2 text-xs font-normal", value ? "text-foreground" : "text-muted-foreground")} />}>
        {value ? `Author: ${value}` : "Author"}
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} data-icon="inline-end" aria-hidden className="size-3" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 gap-0 p-0">
        <div className="flex h-10 items-center gap-2 border-b border-border px-3">
          <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} aria-hidden className="size-4 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && LOGIN.test(typed)) pick(typed);
            }}
            placeholder="A GitHub login"
            aria-label="Find an author"
            className="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div className="flex flex-col p-1.5">
          <MenuRow selected={!value} onClick={() => pick(null)}>
            Anyone
          </MenuRow>
          {shown.map((author) => (
            <MenuRow key={author.login} selected={value?.toLowerCase() === author.login.toLowerCase()} onClick={() => pick(author.login)}>
              <span className="truncate">{author.name ?? author.login}</span>
              {author.name ? <span className="truncate text-xs text-muted-foreground">{author.login}</span> : null}
            </MenuRow>
          ))}
          {typed && LOGIN.test(typed) && !authors.some((author) => author.login.toLowerCase() === typed.toLowerCase()) ? (
            <MenuRow selected={false} onClick={() => pick(typed)}>
              <span className="truncate">Pull requests by {typed}</span>
            </MenuRow>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function MenuRow({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("flex h-8 items-center gap-2 rounded-md px-2 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent", selected && "bg-accent")}
    >
      <span className="flex min-w-0 flex-1 items-baseline gap-2">{children}</span>
      {selected ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-tint-foreground" /> : null}
    </button>
  );
}

// --- the quick views ----------------------------------------------------------------------------------

function QuickViews({
  filters,
  data,
  counts,
  disabled,
  checksOff,
  onChange,
}: {
  filters: PullListFilters;
  data: PullList | undefined;
  /** The views' own counts, when they came. */
  counts: PullViewCounts | undefined;
  disabled: boolean;
  checksOff: boolean;
  onChange: (patch: Partial<PullListFilters>) => void;
}) {
  return (
    <div role="group" aria-label="Quick views" className="flex h-10 items-center gap-1 overflow-x-auto border-y border-border px-5 xl:px-11">
      {VIEWS.map((view) => {
        // From agents when the server can tell which App it acts as; Checks failing while the checks can be read.
        if (view === "agents" && counts && counts.agents === null) return null;
        if (view === "failing" && checksOff) return null;
        const count = view === "all" ? (data ? (data.counts[filters.state] ?? data.total) : undefined) : counts?.[view];
        const selected = filters.view === view;
        const noAccount = view === "review" && data && data.viewer.login === null;
        return (
          <Button
            key={view}
            variant="ghost"
            size="sm"
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => onChange({ view })}
            className={cn(
              "h-[26px] shrink-0 gap-1.5 rounded-[6px] px-2 text-xs text-muted-foreground",
              "aria-pressed:bg-tint aria-pressed:text-tint-foreground aria-pressed:hover:bg-tint",
            )}
          >
            {viewLabel(view, filters.state)}
            {noAccount ? (
              // No GitHub account to ask GitHub about: the view, picked, offers Connect GitHub.
              <span className="text-[12px] leading-4 font-normal">Connect GitHub</span>
            ) : count != null ? (
              <span className="text-[12px] leading-4 font-normal tabular-nums">{countText(count)}</span>
            ) : null}
          </Button>
        );
      })}
    </div>
  );
}

// --- why the list isn't what it should be ------------------------------------------------------------

/** Where a notice's link goes: accepting the App's permissions, or the App's page on the account. */
const LINK_LABEL: Partial<Record<PullListFallback["reason"], string>> = { permissions: "Review on GitHub", forbidden: "Open on GitHub" };

/** The list fell back: why, in a line, where to fix it, and GitHub's own words under Details. */
function FallbackNotice({ fallback }: { fallback: PullListFallback }) {
  return (
    <div role="status" className={cn("flex flex-col gap-1 border-b border-border bg-muted/50 py-2.5", INSET)}>
      <Notice icon={Alert02Icon} iconClass="text-warning" message={fallback.message} url={fallback.url} linkLabel={LINK_LABEL[fallback.reason] ?? "Open on GitHub"} detail={fallback.detail} />
    </div>
  );
}

/** The rows' checks can't be read: one quiet line. */
function ChecksNote({ note }: { note: PullListNote }) {
  return (
    <div role="status" className={cn("flex flex-col gap-1 py-2", INSET)}>
      <Notice icon={InformationCircleIcon} iconClass="text-muted-foreground" message={note.message} url={note.url} linkLabel="Review on GitHub" detail={note.detail} quiet />
    </div>
  );
}

function Notice({
  icon,
  iconClass,
  message,
  url,
  linkLabel,
  detail,
  quiet = false,
}: {
  icon: typeof Alert02Icon;
  iconClass: string;
  message: string;
  url: string | null;
  linkLabel: string;
  detail: string | null;
  quiet?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <p className={cn("flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 leading-5", quiet ? "text-xs text-muted-foreground" : "text-sm text-foreground")}>
        <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className={cn("size-3.5 shrink-0", iconClass)} />
        <span className="min-w-0">{message}</span>
        {url ? (
          <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 text-link hover:underline">
            {linkLabel}
            <ExternalMark />
          </a>
        ) : null}
        {detail ? (
          <CollapsibleTrigger className="inline-flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:underline">
            Details
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className={cn("size-3 transition-transform", open && "rotate-180")} />
          </CollapsibleTrigger>
        ) : null}
      </p>
      {detail ? (
        <CollapsibleContent>
          <pre className="mt-1.5 max-h-40 overflow-auto rounded-md bg-muted px-2.5 py-2 font-mono text-[11px] leading-4 whitespace-pre-wrap text-muted-foreground">{detail}</pre>
        </CollapsibleContent>
      ) : null}
    </Collapsible>
  );
}

/** Where Connect GitHub comes back to: this repo folder, at its Pull requests tab. */
function returnHere(): string {
  if (typeof window === "undefined") return "/";
  const url = new URL(window.location.href);
  url.searchParams.set("tab", "pulls");
  return `${url.pathname}${url.search}`;
}

// --- the rows -------------------------------------------------------------------------------------------

function PullRows({
  mount,
  list,
  filters,
  onChange,
  stale,
}: {
  mount: RepoMount;
  list: PullList;
  filters: PullListFilters;
  onChange: (patch: Partial<PullListFilters>) => void;
  stale: boolean;
}) {
  const { start } = useConnectGithub();
  if (filters.view === "review" && list.viewer.login === null && !list.fallback) {
    return (
      <div className={cn("flex flex-col items-start gap-3 py-8", INSET)}>
        <p className="text-sm text-muted-foreground">Connect GitHub to see the pull requests waiting for your review.</p>
        <Button variant="outline" onClick={() => start(returnHere())}>
          Connect GitHub
        </Button>
      </div>
    );
  }
  if (!list.items.length) {
    return (
      <div className={cn("flex flex-col items-start gap-3 py-8", INSET)}>
        <p className="text-sm text-muted-foreground">{emptyText(filters, mount.repo)}</p>
        {filtered(filters) || filters.view !== "all" ? (
          <Button variant="outline" onClick={() => onChange({ view: "all", author: null, checks: null, q: "" })}>
            Clear filters
          </Button>
        ) : null}
      </div>
    );
  }
  return (
    <ul aria-label="Pull requests" aria-busy={stale} className={cn("flex flex-col transition-opacity", stale && "opacity-60")}>
      {list.items.map((row) => (
        <PullRowItem key={row.number} mount={mount} row={row} />
      ))}
    </ul>
  );
}

/** A row opens the pull request's page in Otterflo (in development while it is built), else GitHub. */
function PullRowItem({ mount, row }: { mount: RepoMount; row: PullRow }) {
  const opener = useOpenItem();
  const inOtterflo = gitPreview();
  const item = { kind: "pull" as const, mountId: mount.id, number: row.number, repo: mount.repo };
  return (
    <li className="border-b border-border">
      <a
        href={inOtterflo ? opener.href(item) : row.url}
        {...(inOtterflo ? {} : { target: "_blank", rel: "noopener noreferrer" })}
        onClick={(event) => {
          if (!inOtterflo || !isPlainClick(event)) return;
          event.preventDefault();
          opener.open(item);
        }}
        className={cn("flex h-[58px] items-center gap-3 outline-none hover:bg-accent focus-visible:bg-accent", INSET)}
      >
        <PullRowContent row={row} />
      </a>
    </li>
  );
}

/** The row's lanes: the mark, the title and its line, checks, review, comments and the author. */
export function PullRowContent({ row, now }: { row: PullRow; now?: Date }) {
  const checks = checksLane(row.checks);
  const review = reviewLane(row);
  const who = rowWho(row);
  return (
    <>
      <span className="flex w-4 shrink-0 self-start pt-[11px]">
        <PullMark row={row} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="truncate text-sm leading-5 font-medium text-foreground">{row.title}</span>
        <span className="flex min-w-0 items-center gap-2 text-[12px] leading-4 text-muted-foreground">
          <span className="shrink-0 tabular-nums">#{row.number}</span>
          <span className="min-w-0 truncate font-mono">{row.branch}</span>
          <span className="shrink-0 whitespace-nowrap">
            · {who}
            {row.updatedAt ? ` · ${updatedText(row.updatedAt, now)}` : ""}
          </span>
        </span>
      </span>
      <span className="flex w-28 shrink-0 items-center gap-[5px] text-[12px] leading-4">
        {checks ? (
          <>
            <HugeiconsIcon
              icon={checks.tone === "failed" ? CancelCircleIcon : checks.tone === "running" ? RadioButtonIcon : CheckmarkCircle02Icon}
              strokeWidth={1.75}
              aria-hidden
              // Running: G12's ring with a dot in it.
              className={cn("size-3.5 shrink-0", checks.tone === "failed" ? "text-destructive" : checks.tone === "running" ? "text-warning [&_circle+circle]:fill-current" : "text-success")}
            />
            <span className={cn("truncate", checks.tone === "failed" ? "text-destructive" : "text-muted-foreground")}>{checks.text}</span>
          </>
        ) : null}
      </span>
      <span className="flex w-[136px] shrink-0 items-center gap-[5px] text-[12px] leading-4">
        {review?.tone === "draft" ? (
          <span className="flex h-[18px] items-center rounded-sm bg-muted px-1.5 font-medium text-muted-foreground">Draft</span>
        ) : review ? (
          <>
            <HugeiconsIcon
              icon={review.tone === "approved" ? Tick02Icon : review.tone === "changes" ? ExclamationMarkIcon : DashedLineCircleIcon}
              strokeWidth={review.tone === "needed" ? 1.75 : 2}
              aria-hidden
              className={cn("size-3.5 shrink-0", review.tone === "approved" ? "text-success" : review.tone === "changes" ? "text-warning" : "text-muted-foreground")}
            />
            <span className={cn("truncate", review.tone === "approved" ? "text-success" : review.tone === "changes" ? "text-warning" : "text-muted-foreground")}>
              {review.text}
            </span>
          </>
        ) : null}
      </span>
      {row.comments === null ? (
        // Not known (the open list fallen back to): the lane stays, empty.
        <span className="w-8 shrink-0" />
      ) : (
        <span className="flex w-8 shrink-0 items-center gap-1 text-[12px] leading-4 text-muted-foreground" aria-label={`${row.comments} comments`}>
          <HugeiconsIcon icon={Comment01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
          <span className="tabular-nums">{row.comments}</span>
        </span>
      )}
      <span className="flex w-[22px] shrink-0 justify-center">
        <Avatar className="size-[22px]" title={who}>
          {row.author?.avatarUrl && !row.openedFor ? <AvatarImage src={row.author.avatarUrl} alt="" /> : null}
          <AvatarFallback className="text-[9px] leading-[10px]">{initials(row.openedFor?.name ?? row.author?.name ?? row.author?.login ?? "?")}</AvatarFallback>
        </Avatar>
      </span>
    </>
  );
}

/** Open (green), a draft (gray), closed (red) or merged (purple), as GitHub marks them. */
function PullMark({ row }: { row: Pick<PullRow, "state" | "draft"> }) {
  const [icon, tone, label] =
    row.state === "merged"
      ? [GitMergeIcon, "text-[#8250df]", "Merged"]
      : row.state === "closed"
        ? [GitPullRequestClosedIcon, "text-destructive", "Closed"]
        : row.draft
          ? [GitPullRequestDraftIcon, "text-muted-foreground", "Draft"]
          : [GitPullRequestIcon, "text-success", "Open"];
  return <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-label={label} className={cn("size-4 shrink-0", tone)} />;
}

function RowSkeletons() {
  return (
    <div aria-hidden className="flex flex-col">
      {[0, 1, 2, 3, 4].map((index) => (
        <div key={index} className={cn("flex h-[58px] items-center gap-3 border-b border-border", INSET)}>
          <Skeleton className="size-4 rounded-full" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-72 max-w-full" />
            <Skeleton className="h-3 w-96 max-w-full" />
          </div>
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-3 w-28" />
        </div>
      ))}
    </div>
  );
}
