import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { ArrowDown01Icon, ArrowRight01Icon, HugeiconsIcon, LockIcon, PencilEdit02Icon, UserMultipleIcon, ViewIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { isApiError } from "@/lib/http/errors";
import { accountQuery, appPageQuery, pluginsQuery, useDeclineRequest, useUpdateAccount } from "../api";
import { accountRulesPatch } from "../abilities";
import { RuleMenu } from "../plugin-page";
import { RULE_ITEM, RuleChip } from "../rules";
import { useConnecting } from "../connecting";
import { connectAction, ruleLabel, type Role } from "../format";
import { entryOffer } from "../home";
import { ProviderTile } from "../provider-tile";
import type { Account, AppApiGroup, AppPage as AppPageData, Plugin, PluginRequest, Rule } from "../types";
import { ruleHeading, rulesAccounts, toolRule } from "./app-rules";
import { NativeChip, StatusDot } from "./app-card";
import { KindBadge } from "../kind-badge";
import { DiscoverBody, PluginsCrumbs } from "./page-bits";
import { lookupsAt } from "@/features/lookups/routes";
import { appHeaderLine, categoryInfo, cardStatus, connectLines, entryCategory, groupLine, LOOKUP_CATEGORY_TITLES, ruleChip } from "./marketplace";
import { AskForAppDialog } from "./request-app-dialog";
import { RequestBanner } from "./request-banner";
import { type AppSearch, discoverAt } from "./routes";

/** How many of each group the page shows before See all. */
const SHOWN = 3;

/** The request the page answers: `?request=`'s, else the newest open one. */
export function pageRequest(requests: readonly PluginRequest[], wanted: string | undefined): PluginRequest | null {
  return (wanted ? requests.find((request) => request.id === wanted) : undefined) ?? requests.find((request) => !request.declinedAt) ?? requests[0] ?? null;
}

/**
 * An app's page (P13; contracts/lookups.md, "An app's page"): what it is, Connect (⌘↵), a request
 * waiting for an owner or admin, what agents can do (reads and changes with their rules by
 * default), how people connect, the lookups it can answer instead, and the facts.
 */
export function AppPage({ provider: given }: { provider?: string } = {}) {
  const { workspace, me } = useActiveWorkspace();
  const role = workspace.role as Role;
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as { provider?: string };
  const search = useSearch({ strict: false }) as AppSearch;
  const provider = given ?? params.provider ?? "";
  const page = useQuery(appPageQuery(workspace.id, provider));
  const { start, dialogs } = useConnecting();
  const decline = useDeclineRequest(workspace.id);
  const [asking, setAsking] = useState(false);
  const opened = useRef(false);
  // The accounts whose rules the page can show, and the one it shows (the workspace's first).
  const plugins = useQuery(pluginsQuery(workspace.id));
  const accounts = rulesAccounts(plugins.data ?? [], provider, me.user.id);
  const [picked, setPicked] = useState<string | null>(null);
  const shown = accounts.find((plugin) => plugin.id === picked) ?? accounts[0] ?? null;
  const account = useQuery({ ...accountQuery(shown?.id ?? ""), enabled: !!shown });
  const ruled = account.data && account.data.id === shown?.id ? account.data : null;
  const update = useUpdateAccount(workspace.id);
  const pick = (target: Account, abilityId: string, rule: Rule) =>
    update.mutate(
      { accountId: target.id, patch: { rules: accountRulesPatch([{ id: abilityId, rule }], target) } },
      { onError: (error) => toast.error("Couldn't change the rule", { description: error instanceof Error ? error.message : undefined }) },
    );
  const data = page.data;
  const request = data ? pageRequest(data.requests, search.request) : null;

  const connect = (answering: PluginRequest | null) => {
    if (!data) return;
    start(data.entry, answering ? { request: { id: answering.id, by: answering.requestedBy.name, team: answering.team ?? null } } : {});
  };

  // The Inbox's Approve (`?connect=1`): the dialog opens once the page is here.
  useEffect(() => {
    if (!search.connect || !data || opened.current) return;
    opened.current = true;
    if (connectAction(data.entry, role)) connect(request && !request.declinedAt ? request : null);
    void navigate({ to: ".", search: (previous: AppSearch) => ({ ...previous, connect: undefined }), replace: true });
  }, [search.connect, data]);

  if (page.isError) {
    const missing = isApiError(page.error, "not_found");
    return (
      <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <PluginsCrumbs trail={[{ label: provider }]} />
        <DiscoverBody>
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            {missing ? "This app isn't something this workspace can connect." : "Can’t load this app."}
            {missing ? (
              <Link {...discoverAt.discover()} className="font-medium text-primary">
                Back to Plugins
              </Link>
            ) : (
              <Button size="sm" variant="outline" onClick={() => void page.refetch()}>
                Try again
              </Button>
            )}
          </div>
        </DiscoverBody>
      </ShortcutScope>
    );
  }

  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <PluginsCrumbs trail={[{ label: data?.entry.name ?? "" }]} />
      <DiscoverBody>
        {!data ? (
          <AppSkeleton />
        ) : (
          <>
            <header className="flex min-w-0 items-center gap-4">
              <ProviderTile provider={data.entry.provider} name={data.entry.name} group={data.entry.group} size={52} />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex min-w-0 items-center gap-2">
                  <h1 className="truncate text-[26px] leading-8 font-semibold tracking-[-0.02em] text-foreground">{data.entry.name}</h1>
                  {data.entry.via === "direct" ? <NativeChip /> : null}
                  <KindBadge kind="verified" />
                </div>
                <p className="truncate text-xs text-muted-foreground">{appHeaderLine(data.summary, data.entry.toolCount)}</p>
                {data.connectedSummary ? (
                  <span className="pt-1">
                    <StatusDot status={cardStatus(data.entry, data.connectedSummary)!} />
                  </span>
                ) : null}
              </div>
              <HeaderAction data={data} role={role} onConnect={() => connect(null)} onAsk={() => setAsking(true)} />
            </header>
            {request ? (
              <RequestBanner
                request={request}
                viewerId={me.user.id}
                canManage={role !== "member" && !!connectAction(data.entry, role)}
                declining={decline.isPending}
                onDecline={() =>
                  decline.mutate(request.id, {
                    onSuccess: () => toast.success("Declined", { description: `${request.requestedBy.name || "They"} will see it on the ${data.entry.name} page.` }),
                    onError: (error) => toast.error("Couldn't decline it", { description: error instanceof Error ? error.message : undefined }),
                  })
                }
                onApprove={() => connect(request)}
              />
            ) : null}
            <div className="flex min-w-0 flex-col items-start gap-8 @4xl:flex-row">
              <section aria-label="What agents can do" className="flex w-full min-w-0 flex-1 flex-col gap-5">
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  <h2 className="text-[15px] leading-[22px] font-semibold text-foreground">What agents can do</h2>
                  <span className="flex-1" />
                  {shown ? <RulesFor accounts={accounts} shown={shown} onPick={setPicked} /> : null}
                </div>
                {!shown && data.entry.kind === "account" ? (
                  <p className="-mt-3 text-[12px] leading-4 text-muted-foreground">The rules every new {data.entry.name} account starts with. Connect one to change them.</p>
                ) : null}
                <ApiGroupCard provider={provider} title="Reads" icon="reads" group={data.apis.reads} account={ruled} busy={update.isPending} onPick={pick} />
                <ApiGroupCard provider={provider} title="Changes" icon="changes" group={data.apis.changes} account={ruled} busy={update.isPending} onPick={pick} />
              </section>
              <SideColumn data={data} />
            </div>
          </>
        )}
      </DiscoverBody>
      {data ? <AskForAppDialog entry={data.entry} open={asking} onClose={() => setAsking(false)} /> : null}
      {dialogs}
    </ShortcutScope>
  );
}

function HeaderAction({ data, role, onConnect, onAsk }: { data: AppPageData; role: Role; onConnect: () => void; onAsk: () => void }) {
  const offer = entryOffer(data.entry, role, undefined);
  if (offer.kind === "connect" && role === "member" && data.entry.kind === "account") {
    // A member connects their own account, or asks an owner or admin for one the team shares.
    const asked = !!data.entry.requested?.mine;
    return (
      <span className="flex shrink-0 items-center gap-2">
        <Button variant="outline" disabled={asked} onClick={onAsk}>
          {asked ? "Asked" : "Ask an admin"}
        </Button>
        <Button shortcut="mod+enter" showShortcut onClick={onConnect}>
          Connect yours
        </Button>
      </span>
    );
  }
  if (offer.kind === "connect") {
    return (
      <Button className="shrink-0" shortcut="mod+enter" showShortcut onClick={onConnect}>
        {data.entry.connected > 0 && data.entry.kind === "account" ? "Connect another" : "Connect"}
      </Button>
    );
  }
  if (offer.kind === "open") {
    return (
      <Link {...at.githubPlugin()} className="shrink-0 text-sm font-medium text-primary">
        Open
      </Link>
    );
  }
  if (offer.kind === "ask") {
    const asked = !!data.entry.requested?.mine;
    return (
      <Button className="shrink-0" variant="outline" disabled={asked} onClick={onAsk}>
        {asked ? "Asked" : "Ask an admin"}
      </Button>
    );
  }
  if (offer.kind === "link") {
    return (
      <Link {...at.settings("otterflo-cloud")} className="flex shrink-0 items-center gap-1.5 text-sm font-medium text-primary">
        <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-hidden className="size-4" />
        Link first
      </Link>
    );
  }
  return <span className="shrink-0 text-xs text-muted-foreground">{offer.why}</span>;
}

/** "Rules for Acme HubSpot ▾" (a menu with more than one account), then "Open account ›". */
function RulesFor({ accounts, shown, onPick }: { accounts: readonly Plugin[]; shown: Plugin; onPick: (id: string) => void }) {
  return (
    <span className="flex min-w-0 items-center gap-3 text-xs">
      <span className="flex min-w-0 items-center gap-1 text-muted-foreground">
        Rules for
        {accounts.length > 1 ? (
          <DropdownMenu>
            <DropdownMenuTrigger aria-label={`Rules for ${shown.name}`} className="flex min-w-0 items-center gap-1 rounded-sm font-medium text-foreground outline-none hover:text-foreground focus-visible:bg-accent">
              <span className="truncate">{shown.name}</span>
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2.2} aria-hidden className="size-3 shrink-0" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Each account has its own rules</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={shown.id} onValueChange={(value) => onPick(value as string)}>
                  {accounts.map((plugin) => (
                    <DropdownMenuRadioItem key={plugin.id} value={plugin.id} className={RULE_ITEM}>
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{plugin.name}</span>
                        <span className="truncate text-xs text-muted-foreground">{plugin.owner.kind === "workspace" ? `Shared · ${plugin.handle ?? ""}` : `Yours · ${plugin.handle ?? ""}`}</span>
                      </span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <span className="truncate font-medium text-foreground">{shown.name}</span>
        )}
      </span>
      <Link {...at.pluginAccount(shown)} className="flex shrink-0 items-center gap-0.5 rounded-sm font-medium text-primary outline-none hover:text-primary-hover focus-visible:bg-accent">
        Open account
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
      </Link>
    </span>
  );
}

/**
 * A group of what agents can do: three rows, See all. With an account shown, each row is the
 * account's rule, a menu for who manages it; without one, the rule every new account starts with.
 */
function ApiGroupCard({
  provider,
  title,
  icon,
  group,
  account,
  busy,
  onPick,
}: {
  provider: string;
  title: string;
  icon: "reads" | "changes";
  group: AppApiGroup;
  account: Account | null;
  busy: boolean;
  onPick: (account: Account, ability: string, rule: Rule) => void;
}) {
  const { workspace } = useActiveWorkspace();
  const [all, setAll] = useState(false);
  const full = useQuery({ ...appPageQuery(workspace.id, provider, true), enabled: all && group.total > group.items.length });
  const items = all ? ((icon === "reads" ? full.data?.apis.reads.items : full.data?.apis.changes.items) ?? group.items) : group.items.slice(0, SHOWN);
  if (group.total === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <HugeiconsIcon icon={icon === "reads" ? ViewIcon : PencilEdit02Icon} strokeWidth={1.8} aria-hidden className="size-3.5 shrink-0 text-foreground" />
        <h3 className="text-xs font-semibold text-foreground">{title}</h3>
        <span className="text-[12px] leading-4 text-muted-foreground">
          {account ? `${group.total.toLocaleString("en-US")} ${group.total === 1 ? "tool" : "tools"} · ${account.name}’s rules` : groupLine(group.total, group.rule)}
        </span>
      </div>
      <ul className="flex flex-col overflow-hidden rounded-[10px] border border-border bg-background">
        {items.map((item) => {
          const chip = ruleChip(item.rule);
          const own = account ? toolRule(account, item.api) : null;
          return (
            <li key={item.api} className="group/row flex h-11 shrink-0 items-center gap-3 border-b border-border px-3.5 last:border-b-0">
              <span title={item.api} className="min-w-0 flex-1 truncate text-xs text-foreground">
                {item.title}
              </span>
              {account && own ? (
                account.canManage ? (
                  <RuleMenu
                    rule={own.rule}
                    takes={own.ability.takes}
                    label={`${item.title}: ${ruleLabel(own.rule)}`}
                    heading={ruleHeading(own)}
                    disabled={busy}
                    compact
                    onPick={(rule) => {
                      if (rule !== own.rule) onPick(account, own.ability.id, rule);
                    }}
                  />
                ) : (
                  <RuleChip rule={own.rule} className="h-5.5 px-1.5" />
                )
              ) : (
                <span
                  className={cn(
                    "shrink-0 rounded-[6px] px-2 text-[12px] leading-5 font-medium",
                    chip.tone === "success" ? "bg-success/10 text-success" : chip.tone === "warning" ? "bg-warning/10 text-warning" : "bg-subtle text-muted-foreground",
                  )}
                >
                  {chip.label}
                </span>
              )}
            </li>
          );
        })}
        {group.total > SHOWN ? (
          <li className="flex h-9 shrink-0 items-center px-3.5">
            <button type="button" onClick={() => setAll((value) => !value)} className="rounded-sm text-[12px] leading-4 font-medium text-primary outline-none hover:text-primary-hover focus-visible:bg-accent">
              {all ? "Show fewer" : `See all ${group.total.toLocaleString("en-US")}`}
            </button>
          </li>
        ) : null}
      </ul>
    </div>
  );
}

function SideColumn({ data }: { data: AppPageData }) {
  const lines = connectLines(data, data.entry.name);
  const lookupCategory = data.canAnswer[0]?.category ?? null;
  const lookupTitle = lookupCategory ? (LOOKUP_CATEGORY_TITLES[lookupCategory] ?? null) : null;
  const facts = [
    data.madeBy ? { label: "Made by", value: data.madeBy } : null,
    { label: "Category", value: categoryInfo(entryCategory(data.entry)).title },
    { label: "Cost", value: data.entry.kind === "account" && data.madeBy ? `Free with your ${data.entry.name} plan` : "Free" },
  ].filter((fact): fact is { label: string; value: string } => fact !== null);
  return (
    <aside className="flex w-full shrink-0 flex-col gap-5 @4xl:w-[300px]">
      <div className="flex flex-col gap-2">
        <h2 className="text-xs font-semibold text-foreground">How people connect</h2>
        <SideLine icon={<HugeiconsIcon icon={UserMultipleIcon} strokeWidth={1.8} aria-hidden className="size-[15px]" />} text={lines.who} />
        <SideLine icon={<HugeiconsIcon icon={LockIcon} strokeWidth={1.8} aria-hidden className="size-[15px]" />} text={lines.signIn} />
      </div>
      {data.canAnswer.length ? (
        <>
          <span aria-hidden className="h-px shrink-0 bg-border" />
          <div className="flex flex-col gap-2">
            <h2 className="text-xs font-semibold text-foreground">Can answer lookups instead</h2>
            {data.canAnswer.map((lookup) => (
              <span key={lookup.lookup} className="flex items-center gap-2 text-xs text-foreground">
                <span aria-hidden className="flex size-[22px] shrink-0 items-center justify-center rounded-[6px] bg-[#E3F5F3] text-[#0F766E] dark:bg-[#0F766E]/20 dark:text-[#7FD6CB]">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="size-3.5">
                    <rect x="2.5" y="5" width="14" height="14" rx="2.5" />
                    <path d="M20 8v6M17 11h6" strokeLinecap="round" />
                  </svg>
                </span>
                {lookup.title}
              </span>
            ))}
            <p className="text-[12px] leading-4 text-muted-foreground">
              From your own {data.entry.name} account, free.{" "}
              {lookupCategory && lookupTitle ? (
                <>
                  Pick it in{" "}
                  <Link {...lookupsAt.category(lookupCategory)} className="text-primary hover:text-primary-hover">
                    Lookups › {lookupTitle}
                  </Link>
                  .
                </>
              ) : null}
            </p>
          </div>
        </>
      ) : null}
      <span aria-hidden className="h-px shrink-0 bg-border" />
      <dl className="flex flex-col gap-1.5">
        {facts.map((fact) => (
          <div key={fact.label} className="flex justify-between gap-3 text-[12px] leading-4">
            <dt className="text-muted-foreground">{fact.label}</dt>
            <dd className="text-right text-foreground">{fact.value}</dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}

function SideLine({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <span className="flex items-center gap-2.5">
      <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-[7px] border border-border bg-muted text-foreground">
        {icon}
      </span>
      <span className="text-xs text-foreground">{text}</span>
    </span>
  );
}

function AppSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-6">
      <div className="flex items-center gap-4">
        <Skeleton className="size-[52px] rounded-xl" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-3 w-72" />
        </div>
      </div>
      <Skeleton className="h-40 w-full rounded-[10px]" />
    </div>
  );
}
