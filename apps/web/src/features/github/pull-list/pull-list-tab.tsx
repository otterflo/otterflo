import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Face } from "@otterflo/ui/components/face";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { ListRow } from "@otterflo/ui/components/list-row";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Segmented } from "@otterflo/ui/components/segmented";
import { Tag } from "@otterflo/ui/components/tag";
import { composing } from "@otterflo/ui/lib/composing";
import { AiChat02Icon, ArrowDown01Icon, ArrowLeft01Icon, ArrowRight01Icon, HugeiconsIcon, Search01Icon, SortingDownIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useNow } from "@/features/chats/use-now";
import { byWords } from "@/features/code/change-view";
import { CopyLinkItem, GithubItem, itemIcon } from "@/features/code/menu-items";
import { useChangeChat } from "@/features/code/own-chat";
import { usePointedRow, type PointedRow } from "@/features/code/pointed-row";
import { RowSkeletons, TryAgain } from "@/features/files/home/home-section";
import { AgentLogo } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { at, urlIn } from "@/lib/links";
import { useView } from "@/lib/theme/view";
import { pageTime } from "@/lib/time";
import { useConnectGithub, useGithubComingBack } from "../accounts";
import { plural } from "../format";
import { GithubNote } from "../github-note";
import type { RepoMount } from "../types";
import { DEFAULT_PULL_FILTERS, pullListQuery, pullViewsQuery } from "./api";
import { CHECKS_LABEL, countText, emptyText, filtered, lineOf, LOGIN, pullTags, rangeText, SORT_LABEL, STATE_LABEL, VIEW_LABEL, type PullLine } from "./format";
import type { PullList, PullListChecks, PullListFallback, PullListFilters, PullListSort, PullListState, PullListView, PullRow, PullViewCounts } from "./types";

/*
 * A repository's pull requests (contracts/github.md, "The repo page"): what is open or closed, a search,
 * the quick views with their counts, 25 rows a page, and Previous and Next. One request a page brings the
 * rows and the Open and Closed counts; the quick views' counts come in a request of their own.
 *
 * When GitHub refuses the list it is never empty: the open pull requests under a line that says why, and
 * the filters wait meanwhile. When the rows' checks can't be read, a line says so, and what sorts by them
 * goes.
 */
export function PullListTab({ mount, filters, onFilters }: { mount: RepoMount; filters: PullListFilters; onFilters: (next: PullListFilters) => void }) {
  const { workspace } = useActiveWorkspace();
  // Connect GitHub starts here too: back from GitHub, the toast and a clean address.
  useGithubComingBack();
  const list = useQuery(pullListQuery(workspace.id, mount.id, filters));
  /** Another filter starts again at the first page. */
  const change = (patch: Partial<PullListFilters>) => onFilters({ ...filters, cursor: null, ...patch });
  const data = list.data;
  const fallback = data?.fallback ?? null;
  const checksOff = Boolean(data?.checksUnavailable);
  const counts = useQuery({ ...pullViewsQuery(workspace.id, mount.id, filters), enabled: !fallback });
  // One that was picked before its checks couldn't be read is let go.
  useEffect(() => {
    if (checksOff && (filters.view === "failing" || filters.checks)) onFilters({ ...filters, view: filters.view === "failing" ? "all" : filters.view, checks: null, cursor: null });
  }, [checksOff]);
  // While falling back, the controls show the open list there is, and wait.
  const shown = fallback ? DEFAULT_PULL_FILTERS : filters;
  const waits = Boolean(fallback);
  const noAccount = shown.view === "review" && !fallback && data?.viewer.login === null;
  const lines = useMemo(() => data?.items.map(lineOf), [data]);
  return (
    <section aria-label="Pull requests" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox key={mount.id} value={shown.q} disabled={waits} onSearch={(q) => change({ q })} />
        <Segmented
          label="Open or closed"
          value={shown.state}
          onChange={(state) => change({ state })}
          items={(["open", "closed"] satisfies PullListState[]).map((state) => ({ value: state, label: [STATE_LABEL[state], data?.counts[state] != null ? countText(data.counts[state]) : ""].join(" ").trim(), disabled: waits }))}
        />
        <SortMenu value={shown.sort} disabled={waits} onPick={(sort) => change({ sort })} />
      </div>
      <div className="-ml-2 flex flex-wrap items-center gap-0.5">
        <QuickViews filters={shown} counts={fallback ? undefined : counts.data} disabled={waits} checksOff={checksOff} onPick={(view) => change({ view })} />
        <AuthorMenu value={shown.author} rows={data?.items ?? []} disabled={waits} onPick={(author) => change({ author })} />
        {checksOff ? null : <ChecksMenu value={shown.checks} disabled={waits} onPick={(checks) => change({ checks })} />}
      </div>
      {fallback ? (
        <GithubNote message={fallback.message} url={fallback.url} linkLabel={LINK_LABEL[fallback.reason]} detail={fallback.detail} />
      ) : data?.checksUnavailable ? (
        <GithubNote message={data.checksUnavailable.message} url={data.checksUnavailable.url} linkLabel="Review on GitHub" detail={data.checksUnavailable.detail} />
      ) : null}
      {!data || !lines ? (
        list.isPending ? (
          <RowSkeletons count={6} />
        ) : (
          // A page that isn't there anymore: from the first one again.
          <TryAgain onRetry={() => (filters.cursor ? change({}) : void list.refetch())}>{failureText(list.error, "The pull requests didn't load.")}</TryAgain>
        )
      ) : noAccount ? (
        <ConnectToReview />
      ) : lines.length === 0 ? (
        <div className="flex min-h-[54px] flex-wrap items-center gap-3 text-sm text-muted-foreground">
          {emptyText(shown, mount.repo)}
          {filtered(shown) || shown.view !== "all" ? (
            <Button variant="outline" size="sm" onClick={() => change({ view: "all", author: null, checks: null, q: "" })}>
              Clear filters
            </Button>
          ) : null}
        </div>
      ) : (
        <PullRows mount={mount} lines={lines} stale={list.isPlaceholderData} />
      )}
      {data && (data.prevCursor || (data.nextCursor && data.items.length > 0)) && !fallback && !noAccount ? <Pages list={data} onTurn={(cursor) => onFilters({ ...filters, cursor })} /> : null}
    </section>
  );
}

/** Where a line's link goes: the App's permissions to accept, or its page on the account. */
const LINK_LABEL: Partial<Record<PullListFallback["reason"], string>> = { permissions: "Review on GitHub", forbidden: "Open on GitHub" };

// --- what shows ----------------------------------------------------------------------------------------

const Down = () => <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} data-icon="inline-end" aria-hidden className="size-3" />;

/** A quiet button that opens a menu. It is ink once something is picked in it. */
const quiet = (picked: boolean) => cn("shrink-0 font-normal", picked ? "text-foreground" : "text-muted-foreground");

/** The list reads again 300 ms after the typing stops, or at once on Enter. */
function SearchBox({ value, disabled, onSearch }: { value: string; disabled: boolean; onSearch: (q: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (text.trim() === value.trim()) return;
    const timer = setTimeout(() => onSearch(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <InputGroup className="w-auto min-w-40 flex-1 @max-[560px]/page:basis-full">
      <InputGroupAddon>
        <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        value={text}
        disabled={disabled}
        maxLength={256}
        placeholder="Search pull requests"
        aria-label="Search pull requests"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !composing(event.nativeEvent)) onSearch(text.trim());
        }}
      />
    </InputGroup>
  );
}

function SortMenu({ value, disabled, onPick }: { value: PullListSort; disabled: boolean; onPick: (sort: PullListSort) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={disabled} aria-label={`Sort: ${SORT_LABEL[value]}`} render={<Button variant="ghost" size="sm" className={quiet(false)} />}>
        <HugeiconsIcon icon={SortingDownIcon} strokeWidth={1.75} data-icon="inline-start" aria-hidden className="size-3.5" />
        {SORT_LABEL[value]}
        <Down />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuRadioGroup value={value} onValueChange={(sort) => onPick(sort as PullListSort)}>
          {(Object.keys(SORT_LABEL) as PullListSort[]).map((sort) => (
            <DropdownMenuRadioItem key={sort} value={sort} closeOnClick>
              {SORT_LABEL[sort]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ChecksMenu({ value, disabled, onPick }: { value: PullListChecks | null; disabled: boolean; onPick: (checks: PullListChecks | null) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={disabled} render={<Button variant="ghost" size="sm" className={quiet(value !== null)} />}>
        {value ? `Checks: ${CHECKS_LABEL[value]}` : "Checks"}
        <Down />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-44">
        <DropdownMenuRadioGroup value={value ?? "any"} onValueChange={(checks) => onPick(checks === "any" ? null : (checks as PullListChecks))}>
          <DropdownMenuRadioItem value="any" closeOnClick>Any</DropdownMenuRadioItem>
          {(Object.keys(CHECKS_LABEL) as PullListChecks[]).map((checks) => (
            <DropdownMenuRadioItem key={checks} value={checks} closeOnClick>
              {CHECKS_LABEL[checks]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Anyone, the authors of the rows in view, or a login somebody types. */
function AuthorMenu({ value, rows, disabled, onPick }: { value: string | null; rows: readonly PullRow[]; disabled: boolean; onPick: (author: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const authors = useMemo(() => {
    const seen = new Map<string, { login: string; name: string | null }>();
    for (const { author } of rows) if (author?.kind === "person" && !seen.has(author.login.toLowerCase())) seen.set(author.login.toLowerCase(), author);
    if (value && !seen.has(value.toLowerCase())) seen.set(value.toLowerCase(), { login: value, name: null });
    return [...seen.values()];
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
      <PopoverTrigger disabled={disabled} render={<Button variant="ghost" size="sm" className={quiet(value !== null)} />}>
        {value ? `Author: ${value}` : "Author"}
        <Down />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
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
        <div className="flex min-h-0 flex-col overflow-y-auto p-1.5">
          <PickRow selected={!value} onClick={() => pick(null)}>
            Anyone
          </PickRow>
          {shown.map((author) => (
            <PickRow key={author.login} selected={value?.toLowerCase() === author.login.toLowerCase()} onClick={() => pick(author.login)}>
              <span className="truncate">{author.name ?? author.login}</span>
              {author.name ? <span className="truncate text-xs text-muted-foreground">{author.login}</span> : null}
            </PickRow>
          ))}
          {typed && LOGIN.test(typed) && !authors.some((author) => author.login.toLowerCase() === typed.toLowerCase()) ? (
            <PickRow selected={false} onClick={() => pick(typed)}>
              <span className="truncate">Pull requests by {typed}</span>
            </PickRow>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function PickRow({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("flex h-8 shrink-0 items-center gap-2 rounded-md px-2 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent", selected && "bg-selected hover:bg-selected-hover focus-visible:bg-selected-hover")}
    >
      <span className="flex min-w-0 flex-1 items-baseline gap-2">{children}</span>
      {selected ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-foreground" /> : null}
    </button>
  );
}

/** Only some of the open or closed ones. Pressing the one that is on lets it go. */
function QuickViews({
  filters,
  counts,
  disabled,
  checksOff,
  onPick,
}: {
  filters: PullListFilters;
  counts: PullViewCounts | undefined;
  disabled: boolean;
  checksOff: boolean;
  onPick: (view: PullListView) => void;
}) {
  return (
    <div role="group" aria-label="Quick views" className="contents">
      {(Object.keys(VIEW_LABEL) as Array<keyof typeof VIEW_LABEL>).map((view) => {
        // From agents when the server can tell which App it acts as; Checks failing while the checks can be read.
        if (view === "agents" && counts?.agents === null) return null;
        if (view === "failing" && checksOff) return null;
        const count = counts?.[view];
        const on = filters.view === view;
        return (
          <Button
            key={view}
            variant="ghost"
            size="sm"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onPick(on ? "all" : view)}
            className="shrink-0 font-normal text-muted-foreground aria-pressed:bg-selected aria-pressed:text-foreground aria-pressed:hover:bg-selected-hover aria-pressed:focus-visible:bg-selected-hover"
          >
            {VIEW_LABEL[view]}
            {count ? <span className="tabular-nums opacity-80">{countText(count)}</span> : null}
          </Button>
        );
      })}
    </div>
  );
}

/** Where Connect GitHub comes back to: this very page. */
function returnHere(): string {
  if (typeof window === "undefined") return "/";
  const url = new URL(window.location.href);
  url.searchParams.set("tab", "pulls");
  return `${url.pathname}${url.search}`;
}

function ConnectToReview() {
  const { start, pending } = useConnectGithub();
  return (
    <div className="flex min-h-[54px] flex-wrap items-center gap-3 text-sm text-muted-foreground">
      Connect GitHub to see the pull requests waiting for your review.
      <Button variant="outline" size="sm" loading={pending} onClick={() => start(returnHere())}>
        Connect GitHub
      </Button>
    </div>
  );
}

function Pages({ list, onTurn }: { list: PullList; onTurn: (cursor: string | null) => void }) {
  return (
    <div className="flex items-center gap-2">
      <span className="flex-1 text-xs text-muted-foreground tabular-nums">{rangeText(list)}</span>
      <Button variant="outline" size="sm" disabled={!list.prevCursor} onClick={() => onTurn(list.prevCursor)}>
        <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={2} data-icon="inline-start" aria-hidden />
        Previous
      </Button>
      <Button variant="outline" size="sm" disabled={!list.nextCursor} onClick={() => onTurn(list.nextCursor)}>
        Next
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} data-icon="inline-end" aria-hidden />
      </Button>
    </div>
  );
}

// --- the rows -------------------------------------------------------------------------------------------

/** Pull requests of one repository. Each leads to its page in Code. */
export function PullRows({ mount, lines, stale = false }: { mount: Pick<RepoMount, "id" | "name">; lines: readonly PullLine[]; /** Another page is on its way. */ stale?: boolean }) {
  const { me } = useActiveWorkspace();
  const minute = useNow(60_000);
  const now = useMemo(() => new Date(minute), [minute]);
  const pointed = usePointedRow(
    lines,
    ({ number }) => number,
    ({ number, title }) => ({ kind: "pull", id: `${mount.id}/${number}`, label: title }),
  );
  return (
    <ul aria-label="Pull requests" aria-busy={stale} className={cn("flex flex-col transition-opacity", stale && "opacity-60")}>
      {lines.map((line) => (
        <li key={line.number}>
          <PullLineRow mount={mount} line={line} me={me.user.id} now={now} pointed={pointed} />
        </li>
      ))}
    </ul>
  );
}

function PullLineRow({ mount, line, me, now, pointed }: { mount: Pick<RepoMount, "id" | "name">; line: PullLine; me: string; now: Date; pointed: PointedRow<PullLine> }) {
  const { workspace } = useActiveWorkspace();
  const detailed = useView() === "detailed";
  const changeChat = useChangeChat();
  const target = at.pull({ id: mount.id, repo: mount.name }, line.number);
  const ask = () => pointed.ask(line);
  const { agent, person } = line.by;
  return (
    <ListRow
      title={line.title}
      picture={agent ? <AgentLogo agent={{ id: agent.id, logo: agent.id }} size={28} /> : <Face aria-hidden name={person?.name ?? "Someone"} picture={line.picture} />}
      note={[detailed ? line.branch : null, byWords(line.by, me), `#${line.number}`, line.comments ? plural(line.comments, "comment") : null]}
      tags={
        <>
          {line.state === "open" && line.checks.state === "passed" ? (
            <span title="Checks pass" className="flex">
              <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-success" />
              <span className="sr-only">Checks pass</span>
            </span>
          ) : null}
          {pullTags(line).map(({ tone, text }, index) => (
            <Tag key={text} tone={tone} className={cn(index > 0 && "@max-[760px]/page:hidden")}>
              {text}
            </Tag>
          ))}
        </>
      }
      time={pageTime(line.at, now)}
      render={<Link {...target} search={changeChat(null) as never} />}
      pointed={pointed.isPointed(line)}
      onAsk={ask}
      menu={
        <DropdownMenu>
          <DropdownMenuTrigger render={<RowButton label={`More for ${line.title}`} />} />
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem onClick={ask}>
              {itemIcon(AiChat02Icon)}
              Ask about this
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <GithubItem url={line.url} />
            <CopyLinkItem address={() => urlIn(workspace.slug, target)} />
          </DropdownMenuContent>
        </DropdownMenu>
      }
    />
  );
}
