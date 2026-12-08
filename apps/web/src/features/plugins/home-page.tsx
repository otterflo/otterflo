import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import {
  Alert02Icon,
  ArrowRight01Icon,
  Clock01Icon,
  CloudIcon,
  FlashIcon,
  HugeiconsIcon,
  LockIcon,
  AgentSparkleIcon,
  Message01Icon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  RepeatIcon,
  Search01Icon,
  SecurityCheckIcon,
  Task01Icon,
  ViewIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { WorkspaceSummary } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { CloudBanners } from "@/features/cloud/banners";
import type { PluginsHomeSearch } from "./activity";
import { activityQuery, askedQuery, catalogQuery, nudgesQuery, pluginsQuery, useDisconnectAccount } from "./api";
import { isSnoozed } from "./nudges";
import { PluginNudge } from "./teamspace-plugins";
import { useAskAdmin, useConnecting } from "./connecting";
import { canOpen, connectAction, groupTitle, rowSubtitle, rowTitle, serverNotLinked, statusNote, type Role } from "./format";
import { askedCount, askedPlace, catalogEntries, entryOffer, pluginMatches, pluginTarget, type EntryOffer } from "./home";
import { latelyLine } from "./lately";
import { WeekBars } from "./plugin-page";
import { ProviderTile } from "./provider-tile";
import type { AbilityCounts, AskedProvider, CatalogEntry, Plugin, PluginLately } from "./types";
import { WindowControlsSlot, windowDragRegion } from "@/shell/window-chrome";

/*
 * The Plugins home (W142; contracts/plugins.md, "The home"): what is connected, with its health,
 * who added it, its week and its newest item; the plugins agents asked for; and the catalog by
 * group, with search. `?category=` shows the catalog alone, one group or all.
 */
export function PluginsHomePage() {
  const { workspace, me } = useActiveWorkspace();
  const role = workspace.role as Role;
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as PluginsHomeSearch;
  const plugins = useQuery(pluginsQuery(workspace.id));
  const catalog = useQuery(catalogQuery(workspace.id));
  const activity = useQuery(activityQuery(workspace.id));
  const asked = useQuery(askedQuery(workspace.id));
  const nudges = useQuery(nudgesQuery(workspace.id));
  const { start, dialogs } = useConnecting();
  // A provider one of the person's teams uses each person's way connects as their own (contracts/plugins.md, "Teamspace plugins").
  const ownFor = (provider: string, asked = false) => (asked || nudges.data?.some((nudge) => nudge.provider === provider) ? { owner: "me" as const } : {});
  const askAdmin = useAskAdmin();
  const [query, setQuery] = useState(search.q ?? "");
  const category = search.category ?? null;

  // The Inbox's Connect on a request (`?connect=notion`): starts connecting once the catalog is here.
  useEffect(() => {
    if (!search.connect || !catalog.data) return;
    const entry = catalog.data.entries.find((candidate) => candidate.provider === search.connect);
    if (entry && (connectAction(entry, role) || (entry.kind === "github" && entry.connected > 0))) start(entry, ownFor(entry.provider, search.owner === "me"));
    void navigate({ to: ".", search: (previous: PluginsHomeSearch) => ({ ...previous, connect: undefined, owner: undefined }), replace: true });
    // Once per address.
  }, [search.connect, catalog.data]);

  const lately = useMemo(() => new Map((activity.data?.plugins ?? []).map((plugin) => [plugin.id, plugin])), [activity.data]);
  const connected = useMemo(() => (plugins.data ?? []).filter((plugin) => pluginMatches(plugin, query)), [plugins.data, query]);
  const entries = catalog.data?.entries ?? [];
  const shown = catalogEntries(entries, { category: category ?? "all", query });
  const askedRows = useMemo(() => (asked.data ?? []).filter((row) => !query || pluginMatches({ name: row.providerName, providerName: row.providerName, provider: row.provider, group: row.group }, query)), [asked.data, query]);
  const title = category && category !== "all" ? groupTitle(category) : category === "all" ? "All plugins" : "Plugins";
  const offerFor = (entry: CatalogEntry): EntryOffer => entryOffer(entry, role, catalog.data?.cloud);
  const act = (entry: CatalogEntry) => {
    const offer = offerFor(entry);
    if (offer.kind === "ask") askAdmin.ask(entry);
    else if (offer.kind === "open") void navigate(at.githubPlugin());
    else if (offer.kind === "link") void navigate(at.settings("otterflo-cloud"));
    else if (offer.kind === "connect") start(entry, ownFor(entry.provider));
  };

  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div {...windowDragRegion()} className="flex h-11 shrink-0 items-center gap-3 border-b border-border pr-3 pl-6">
        <h1 className="shrink-0 text-sm font-semibold text-foreground">{title}</h1>
        <InputGroup className="ml-2 h-7 w-85 max-w-full">
          <InputGroupAddon>
            <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          </InputGroupAddon>
          <InputGroupInput aria-label="Search plugins" placeholder="Search plugins, reads and triggers" value={query} onChange={(event) => setQuery(event.target.value)} />
        </InputGroup>
        <span className="flex-1" />
        <Link {...at.settings("agent-rules")} className={cn(buttonVariants({ variant: "ghost" }), "shrink-0 text-muted-foreground")}>
          <HugeiconsIcon icon={SecurityCheckIcon} strokeWidth={1.75} data-icon="inline-start" />
          Agent rules
        </Link>
        <WindowControlsSlot />
      </div>
      <div className="@container min-h-0 flex-1 overflow-y-auto">
        <div className="flex min-w-0 flex-col gap-8 px-6 pt-5 pb-16">
          <CloudBanners place="plugins" />
          {category
            ? null
            : (nudges.data ?? [])
                .filter((nudge) => !isSnoozed(workspace.id, nudge))
                .map((nudge) => {
                  const entry = entries.find((candidate) => candidate.provider === nudge.provider);
                  return entry ? <PluginNudge key={`${nudge.teamId}:${nudge.provider}`} nudge={nudge} onConnect={() => start(entry, { owner: "me", only: "me" })} /> : null;
                })}
          {category ? null : (
            <ConnectedSection
              plugins={connected}
              loading={plugins.isPending}
              error={plugins.isError}
              lately={lately}
              viewerId={me.user.id}
              workspace={workspace}
              searching={query.trim().length > 0}
              onRetry={() => void plugins.refetch()}
            />
          )}
          {category || askedRows.length === 0 ? null : (
            <AskedShelf rows={askedRows} entries={entries} viewerId={me.user.id} offerFor={offerFor} onAct={act} asked={askAdmin.asked} pending={askAdmin.pending} />
          )}
          <section aria-label="Browse" className="flex min-w-0 flex-col gap-4">
            <div className="flex h-5 items-center gap-2 pl-px">
              <h2 className="text-sm font-semibold text-foreground">{category ? title : "Browse"}</h2>
              <span className="text-xs text-muted-foreground tabular-nums">{shown.length}</span>
              <span className="flex-1" />
              <CountsLegend />
            </div>
            {serverNotLinked(catalog.data) ? <LinkLine canLink={!!catalog.data?.cloud.canLink} /> : null}
            {catalog.isPending ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(232px,1fr))] gap-3" aria-busy="true">
                {Array.from({ length: 4 }, (_, index) => (
                  <Skeleton key={index} className="h-24 rounded-[10px]" />
                ))}
              </div>
            ) : shown.length === 0 ? (
              <p className="rounded-[10px] border border-dashed border-border-focus/60 px-4 py-6 text-center text-xs text-muted-foreground">
                {query ? "No plugin by that name." : "Nothing to connect here yet."}
              </p>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(232px,1fr))] gap-3">
                {shown.map((entry) => (
                  <CatalogCard key={entry.provider} entry={entry} offer={offerFor(entry)} asked={askAdmin.asked.has(entry.provider)} busy={askAdmin.pending === entry.provider} onAct={() => act(entry)} />
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
      {dialogs}
    </ShortcutScope>
  );
}

// Connected -----------------------------------------------------------------------------------------

function ConnectedSection({
  plugins,
  loading,
  error,
  lately,
  viewerId,
  workspace,
  searching,
  onRetry,
}: {
  plugins: Plugin[];
  loading: boolean;
  error: boolean;
  lately: ReadonlyMap<string, PluginLately>;
  viewerId: string;
  workspace: WorkspaceSummary;
  searching: boolean;
  onRetry: () => void;
}) {
  return (
    <section aria-label="Connected" className="flex min-w-0 flex-col gap-2">
      <div className="flex h-5 items-center gap-3 pr-3.5 pl-px">
        <h2 className="text-sm font-semibold text-foreground">Connected</h2>
        <span className="text-xs text-muted-foreground tabular-nums">{loading ? "" : plugins.length}</span>
        <span className="flex-1" />
        <span className="hidden w-[150px] shrink-0 text-xs text-muted-foreground @2xl:block">This week</span>
        <span className="hidden w-[330px] shrink-0 text-xs text-muted-foreground @4xl:block">Lately</span>
        <span className="w-3.5 shrink-0" />
      </div>
      {loading ? (
        <div className="flex flex-col overflow-hidden rounded-[10px] border border-border" aria-busy="true">
          {Array.from({ length: 3 }, (_, index) => (
            <div key={index} className="flex h-11 items-center gap-3 border-b border-border px-3 last:border-b-0">
              <Skeleton className="size-7 rounded-[7px]" />
              <Skeleton className="h-3 w-48" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="flex items-center gap-3 rounded-[10px] border border-border px-3 py-3 text-xs text-muted-foreground">
          Can’t load the plugins.
          <Button size="sm" variant="outline" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : plugins.length === 0 ? (
        <p className="rounded-[10px] border border-dashed border-border-focus/60 px-4 py-5 text-center text-xs text-muted-foreground">
          {searching ? "Nothing connected by that name." : "Nothing is connected yet. Connect one from the catalog below, and agents can use it under your rules."}
        </p>
      ) : (
        <ul className="flex flex-col overflow-hidden rounded-[10px] border border-border">
          {plugins.map((plugin) => (
            <ConnectedRow key={plugin.id} plugin={plugin} lately={lately.get(plugin.id)} viewerId={viewerId} workspace={workspace} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** A 44 row: the tile, its name and line (who added it), this week, its newest item, a chevron. */
function ConnectedRow({ plugin, lately, viewerId, workspace }: { plugin: Plugin; lately: PluginLately | undefined; viewerId: string; workspace: WorkspaceSummary }) {
  const openable = canOpen(plugin, viewerId);
  const note = statusNote(plugin);
  const line = latelyLine(lately, viewerId);
  const added = plugin.createdBy ? `Added by ${plugin.createdBy.userId === viewerId ? "you" : plugin.createdBy.name}` : null;
  const body = (
    <>
      <ProviderTile provider={plugin.provider} name={plugin.providerName} size={28} />
      <span className="flex min-w-0 flex-1 basis-0 flex-col">
        <span className="truncate text-sm font-medium text-foreground">{rowTitle(plugin)}</span>
        <span className="truncate text-xs text-muted-foreground">{[rowSubtitle(plugin), added].filter(Boolean).join(" · ")}</span>
      </span>
      <span className="hidden w-[150px] shrink-0 @2xl:flex">{openable && lately ? <WeekBars days={lately.days} /> : null}</span>
      <span className="hidden w-[330px] min-w-0 shrink-0 items-center gap-2 @4xl:flex">
        {note && note.tone === "warning" ? (
          <>
            <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-warning" />
            <span className="truncate text-xs text-warning">{note.text}</span>
          </>
        ) : line ? (
          <LatelyLine text={line.text} tone={line.tone} />
        ) : (
          <span className="truncate text-xs text-muted-foreground">{openable ? (note ? note.text : "Nothing yet") : "Only its person sees what it does"}</span>
        )}
      </span>
    </>
  );
  if (!openable) {
    return (
      <li className="flex h-11 shrink-0 items-center gap-3 border-b border-border px-3 last:border-b-0">
        {body}
        <OthersAccountMenu plugin={plugin} workspaceId={workspace.id} />
      </li>
    );
  }
  return (
    <li className="border-b border-border last:border-b-0">
      <Link {...pluginTarget(plugin)} search={{}} className="flex h-11 shrink-0 items-center gap-3 px-3 outline-none hover:bg-accent focus-visible:bg-accent">
        {body}
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
}

function LatelyLine({ text, tone }: { text: string; tone: string }) {
  if (tone === "working") {
    return (
      <>
        <HalftoneSea state="working" size="row" className="shrink-0" />
        <span className="truncate text-xs text-tint-foreground">{text}</span>
      </>
    );
  }
  if (tone === "waiting") {
    return (
      <span className="flex h-5.5 min-w-0 items-center gap-1.5 rounded-[6px] bg-warning/10 px-2 text-xs font-medium text-warning">
        <HugeiconsIcon icon={Clock01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
        <span className="truncate">{text}</span>
      </span>
    );
  }
  return (
    <>
      <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-agent" />
      <span className="truncate text-xs text-muted-foreground">{text}</span>
    </>
  );
}

/** Someone else's own account, as an owner or admin sees it: its row and Disconnect. */
function OthersAccountMenu({ plugin, workspaceId }: { plugin: Plugin; workspaceId: string }) {
  const { workspace } = useActiveWorkspace();
  const disconnect = useDisconnectAccount(workspaceId);
  const [confirming, setConfirming] = useState(false);
  if (workspace.role === "member" || plugin.kind !== "account") return <span className="w-3.5 shrink-0" />;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More for ${plugin.name}`} className="-mr-1" />}>
          <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem variant="destructive" onClick={() => setConfirming(true)}>
            Disconnect
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {plugin.name}?</AlertDialogTitle>
            <AlertDialogDescription>Agents stop using it now, and routines that need it pause.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              loading={disconnect.isPending}
              onClick={() =>
                disconnect.mutate(plugin.id, {
                  onSuccess: () => setConfirming(false),
                  onError: (error) => toast.error("Couldn't disconnect", { description: error instanceof Error ? error.message : undefined }),
                })
              }
            >
              Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// Agents asked for --------------------------------------------------------------------------------------

function AskedShelf({
  rows,
  entries,
  viewerId,
  offerFor,
  onAct,
  asked,
  pending,
}: {
  rows: AskedProvider[];
  entries: readonly CatalogEntry[];
  viewerId: string;
  offerFor: (entry: CatalogEntry) => EntryOffer;
  onAct: (entry: CatalogEntry) => void;
  asked: ReadonlySet<string>;
  pending: string | null;
}) {
  return (
    <section aria-label="Agents asked for" className="flex min-w-0 flex-col gap-2">
      <div className="flex h-5 items-center gap-1.5 pl-px">
        <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 text-agent" />
        <h2 className="text-sm font-semibold text-foreground">Agents asked for</h2>
        <span className="text-xs text-muted-foreground">in the last 30 days</span>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(296px,1fr))] gap-3">
        {rows.map((row) => {
          const entry = entries.find((candidate) => candidate.provider === row.provider) ?? null;
          const place = askedPlace(row, viewerId);
          const PlaceIcon = row.latest?.where?.kind === "task" ? Task01Icon : row.latest?.where?.kind === "routine" ? RepeatIcon : Message01Icon;
          return (
            <article key={row.provider} aria-label={row.providerName} className="flex min-w-0 flex-col gap-3 rounded-[10px] border border-border bg-muted/50 p-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <ProviderTile provider={row.provider} name={row.providerName} size={32} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium text-foreground">{entry?.name ?? row.providerName}</span>
                  <span className="truncate text-xs text-muted-foreground">{groupTitle(entry?.group ?? row.group)}</span>
                </span>
                <span className="flex h-5 shrink-0 items-center gap-1 rounded-[6px] bg-agent-tint px-1.75 text-xs font-semibold text-agent-foreground">
                  <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={2} aria-hidden className="size-2.75" />
                  {askedCount(row.runs)}
                </span>
              </div>
              <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                <HugeiconsIcon icon={PlaceIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
                <span className="truncate">{place ?? "In runs you can’t open"}</span>
              </div>
              <div className="flex items-center gap-2.5">
                <Counts counts={entry?.counts ?? null} />
                <span className="flex-1" />
                {entry ? (
                  <OfferButton offer={offerFor(entry)} asked={asked.has(entry.provider)} busy={pending === entry.provider} onClick={() => onAct(entry)} />
                ) : (
                  <span className="text-xs text-muted-foreground">Not available here</span>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

// The catalog ---------------------------------------------------------------------------------------------

function CatalogCard({ entry, offer, asked, busy, onAct }: { entry: CatalogEntry; offer: EntryOffer; asked: boolean; busy: boolean; onAct: () => void }) {
  return (
    <article aria-label={entry.name} className="flex min-w-0 flex-col gap-2.5 rounded-[10px] border border-border bg-muted/50 p-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <ProviderTile provider={entry.provider} name={entry.name} size={28} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium text-foreground">{entry.name}</span>
          <span className="truncate text-xs text-muted-foreground">{entry.connected > 0 ? `${groupTitle(entry.group)} · ${entry.connected} connected` : groupTitle(entry.group)}</span>
        </span>
        <OfferButton offer={offer} asked={asked} busy={busy} onClick={onAct} />
      </div>
      <Counts counts={entry.counts ?? null} />
    </article>
  );
}

/** Reads, changes and triggers in numbers, with their icons (W142's legend). */
function Counts({ counts }: { counts: AbilityCounts | null }) {
  if (!counts) return <span className="h-4" />;
  const parts = [
    { key: "reads", icon: ViewIcon, value: counts.reads, label: "reads" },
    { key: "changes", icon: PencilEdit02Icon, value: counts.changes, label: "changes" },
    { key: "triggers", icon: FlashIcon, value: counts.triggers, label: "triggers" },
  ];
  return (
    <span className="flex items-center gap-3" aria-label={parts.map((part) => `${part.value} ${part.label}`).join(", ")}>
      {parts.map((part) => (
        <span key={part.key} aria-hidden className={cn("flex items-center gap-1 text-xs tabular-nums", part.value ? "text-muted-foreground" : "text-muted-foreground/50")}>
          <HugeiconsIcon icon={part.icon} strokeWidth={1.75} className="size-3.5" />
          {part.value}
        </span>
      ))}
    </span>
  );
}

function CountsLegend() {
  return (
    <span className="hidden items-center gap-3 text-xs text-muted-foreground sm:flex">
      <span className="flex items-center gap-1">
        <HugeiconsIcon icon={ViewIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
        Reads
      </span>
      <span className="flex items-center gap-1">
        <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
        Changes
      </span>
      <span className="flex items-center gap-1">
        <HugeiconsIcon icon={FlashIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
        Triggers
      </span>
    </span>
  );
}

/** A card's one button: Connect, Open, Link this server or Ask an admin; or why it can't connect. */
function OfferButton({ offer, asked, busy, onClick }: { offer: EntryOffer; asked: boolean; busy: boolean; onClick: () => void }) {
  if (offer.kind === "none") return <span className="shrink-0 text-xs text-muted-foreground">{offer.why}</span>;
  if (offer.kind === "ask") {
    return (
      <Button size="sm" variant="outline" className="shrink-0" disabled={asked} loading={busy} onClick={onClick}>
        {asked ? "Asked" : "Ask an admin"}
      </Button>
    );
  }
  if (offer.kind === "link") {
    return (
      <Button size="sm" variant="outline" className="shrink-0" onClick={onClick}>
        <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} data-icon="inline-start" />
        Link first
      </Button>
    );
  }
  return (
    <Button size="sm" variant={offer.kind === "open" ? "outline" : "default"} className="shrink-0" onClick={onClick}>
      {offer.kind === "open" ? "Open" : "Connect"}
    </Button>
  );
}

/**
 * W132's line while the server isn't linked: for a server admin, Link this server (Settings ›
 * Otterflo Cloud); for anyone else, who can.
 */
function LinkLine({ canLink }: { canLink: boolean }) {
  return (
    <div className={cn("flex items-center gap-3 rounded-[10px] border py-2 pr-2 pl-3", canLink ? "border-primary/15 bg-tint" : "border-dashed border-border-focus")}>
      <span aria-hidden className={cn("flex size-7 shrink-0 items-center justify-center rounded-[7px]", canLink ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
        <HugeiconsIcon icon={CloudIcon} strokeWidth={1.8} className="size-4" />
      </span>
      <p className="min-w-0 flex-1 text-sm text-foreground">
        {canLink ? "Link this server to Otterflo Cloud to connect Notion and more." : "A server admin can link this server to Otterflo Cloud to connect Notion and more."}
      </p>
      {canLink ? (
        <Link {...at.settings("otterflo-cloud")} className={cn(buttonVariants({ size: "sm" }), "shrink-0")}>
          Link this server
        </Link>
      ) : null}
    </div>
  );
}
