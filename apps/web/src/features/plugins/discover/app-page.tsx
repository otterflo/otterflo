import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, LockIcon, PencilEdit02Icon, UserMultipleIcon, ViewIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { isApiError } from "@/lib/http/errors";
import { accountQuery, appPageQuery, pluginsQuery, useApproveRequest, useDeclineRequest, useUpdateAccount } from "../api";
import { AccountSections } from "../account-page";
import { accountPatch, RULES, sectionChanges, sectionRule, type RuleChange } from "../abilities";
import { PolicyNote, RuleChip, RuleToggle } from "../rules";
import { effectiveRule } from "../policy";
import { WorkspacePolicyPanel } from "./policy-panel";
import { useConnecting } from "../connecting";
import { connectAction, type Role } from "../format";
import { entryOffer } from "../home";
import { ProviderTile } from "../provider-tile";
import type { Account, AppApiGroup, AppPage as AppPageData, Plugin, PluginRequest } from "../types";
import { rulesAccounts, sectionOf, toolRule } from "./app-rules";
import { NativeChip, StatusDot } from "./app-card";
import { KindBadge } from "../kind-badge";
import { DiscoverBody, PluginsCrumbs } from "./page-bits";
import { lookupsAt } from "@/features/lookups/routes";
import { appHeaderLine, categoryInfo, cardStatus, connectLines, entryCategory, groupLine, LOOKUP_CATEGORY_TITLES, ruleChip } from "./marketplace";
import { AskForAppDialog } from "./request-app-dialog";
import { RequestBanner } from "./request-banner";
import { type AppSearch, discoverAt } from "./routes";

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
  // Every tool, none folded away: `?apis=all`.
  const page = useQuery(appPageQuery(workspace.id, provider, true));
  const { start, dialogs } = useConnecting();
  const decline = useDeclineRequest(workspace.id);
  const approve = useApproveRequest(workspace.id);
  const [asking, setAsking] = useState(false);
  const opened = useRef(false);
  // The accounts whose rules the page can show, and the one it shows (the workspace's first).
  const plugins = useQuery(pluginsQuery(workspace.id));
  const accounts = rulesAccounts(plugins.data ?? [], provider, me.user.id);
  // `?account=` (an account's old address comes here with it) picks one; a tab picks another.
  const [picked, setPicked] = useState<string | null>(search.account ?? null);
  const pickAccount = (id: string) => {
    setPicked(id);
    void navigate({ to: ".", search: (previous: AppSearch) => ({ ...previous, account: id }), replace: true });
  };
  const shown = accounts.find((plugin) => plugin.id === picked) ?? accounts[0] ?? null;
  const account = useQuery({ ...accountQuery(shown?.id ?? ""), enabled: !!shown });
  const ruled = account.data && account.data.id === shown?.id ? account.data : null;
  const update = useUpdateAccount(workspace.id);
  const pick = (target: Account, changes: RuleChange[]) =>
    changes.length &&
    update.mutate(
      { accountId: target.id, patch: accountPatch(changes, target) },
      { onError: (error) => toast.error("Couldn't change the rule", { description: error instanceof Error ? error.message : undefined }) },
    );
  const data = page.data;
  const request = data ? pageRequest(data.requests, search.request) : null;

  const connect = (answering: PluginRequest | null) => {
    if (!data) return;
    const go = () => start(data.entry, answering ? { request: { id: answering.id, by: answering.requestedBy.name, team: answering.team ?? null } } : {});
    // An app the workspace doesn't allow: approving the request allows it first (contracts/plugins.md, "Workspace policy").
    if (answering && data.policy && !data.policy.allowed) {
      approve.mutate(answering.id, {
        onSuccess: go,
        onError: (error) => toast.error(`Couldn't allow ${data.entry.name}`, { description: error instanceof Error ? error.message : undefined }),
      });
      return;
    }
    go();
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
              <div className="flex w-full min-w-0 flex-1 flex-col gap-5">
                {data.policy && role !== "member" ? (
                  <WorkspacePolicyPanel
                    workspaceId={workspace.id}
                    workspaceName={workspace.name}
                    appKey={data.entry.provider}
                    appName={data.entry.name}
                    policy={data.policy}
                    apis={data.apis}
                  />
                ) : null}
                {accounts.length > 1 && shown ? <AccountTabs accounts={accounts} shown={shown} onPick={pickAccount} /> : null}
                {ruled ? (
                  <AccountSections
                    account={ruled}
                    rules={<WhatAgentsCanDo data={data} account={ruled} busy={update.isPending} onPick={pick} />}
                  />
                ) : (
                  <WhatAgentsCanDo data={data} account={null} busy={update.isPending} onPick={pick} />
                )}
              </div>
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
  // An app the workspace doesn't allow: nobody connects it; members can ask for it (contracts/plugins.md, "Workspace policy").
  if (data.entry.allowed === false && data.entry.kind === "account") {
    if (role !== "member") return <span className="shrink-0 text-xs text-muted-foreground">Not allowed in this workspace</span>;
    const asked = !!data.entry.requested?.mine;
    return (
      <Button className="shrink-0" variant="outline" disabled={asked} onClick={onAsk}>
        {asked ? "Asked" : "Ask for it"}
      </Button>
    );
  }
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

/**
 * The app's connected accounts as line tabs (the kit's), when there is more than one: each with
 * its app's icon and name, a dot when it needs reconnecting. Its handle and the rest are below.
 */
function AccountTabs({ accounts, shown, onPick }: { accounts: readonly Plugin[]; shown: Plugin; onPick: (id: string) => void }) {
  return (
    <Tabs value={shown.id} onValueChange={(value) => onPick(value as string)}>
      <TabsList variant="line" aria-label="Accounts" className="h-10 gap-6 overflow-x-auto group-data-horizontal/tabs:h-10">
        {accounts.map((plugin) => (
          <TabsTrigger key={plugin.id} value={plugin.id} title={plugin.handle ? `${plugin.name} · ${plugin.handle}` : plugin.name} className="max-w-72 gap-2">
            <ProviderTile provider={plugin.provider} name={plugin.providerName} group={plugin.group} size={16} />
            <span className="truncate">{plugin.name}</span>
            {plugin.status === "needs_reconnect" ? <span aria-label="Needs reconnecting" className="size-1.5 shrink-0 rounded-full bg-warning" /> : null}
            {plugin.status === "paused" ? <span aria-label="Paused" className="size-1.5 shrink-0 rounded-full bg-muted-foreground" /> : null}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

/** What agents can do: Reads and Changes, the account's rules when one is shown, else the ones a new account starts with. */
function WhatAgentsCanDo({ data, account, busy, onPick }: { data: AppPageData; account: Account | null; busy: boolean; onPick: (account: Account, changes: RuleChange[]) => void }) {
  return (
    <section aria-label="What agents can do" className="flex w-full min-w-0 flex-col gap-5">
      <h2 className="text-[15px] leading-[22px] font-semibold text-foreground">What agents can do</h2>
      {!account && data.entry.kind === "account" ? (
        <p className="-mt-3 text-[12px] leading-4 text-muted-foreground">The rules every new {data.entry.name} account starts with. Connect one to change them.</p>
      ) : null}
      <ApiGroupCard title="Reads" icon="reads" group={data.apis.reads} account={account} busy={busy} onPick={onPick} />
      <ApiGroupCard title="Changes" icon="changes" group={data.apis.changes} account={account} busy={busy} onPick={onPick} />
    </section>
  );
}

/**
 * A group of what agents can do: every tool, none hidden. With an account shown, each row is the
 * account's rule, a menu for who manages it; without one, the rule every new account starts with.
 */
function ApiGroupCard({
  title,
  icon,
  group,
  account,
  busy,
  onPick,
}: {
  title: string;
  icon: "reads" | "changes";
  group: AppApiGroup;
  account: Account | null;
  busy: boolean;
  onPick: (account: Account, changes: RuleChange[]) => void;
}) {
  const items = group.items;
  // The whole section, one click: every ability its tools have in the account.
  const section = account?.canManage ? sectionOf(account, icon) : null;
  if (group.total === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-h-6.5 items-center gap-2 pr-[15px]">
        <HugeiconsIcon icon={icon === "reads" ? ViewIcon : PencilEdit02Icon} strokeWidth={1.8} aria-hidden className="size-3.5 shrink-0 text-foreground" />
        <h3 className="text-xs font-semibold text-foreground">{title}</h3>
        <span className="min-w-0 flex-1 truncate text-[12px] leading-4 text-muted-foreground">
          {account ? `${group.total.toLocaleString("en-US")} ${group.total === 1 ? "tool" : "tools"} · ${account.name}’s rules${heldLine(account, items)}` : groupLine(group.total, group.rule)}
        </span>
        {account && section?.items.length ? (
          <>
            <span className="shrink-0 text-[12px] leading-4 text-muted-foreground">All {title.toLowerCase()}</span>
            <RuleToggle
              value={sectionRule(section.rules)}
              takes={RULES.filter((rule) => section.items.some((item) => item.takes.includes(rule)))}
              label={`Every ${title.toLowerCase().replace(/s$/, "")}`}
              disabled={busy}
              policy={section.policy}
              onPick={(rule) => onPick(account, sectionChanges(section.items, rule))}
            />
          </>
        ) : null}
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
              {account && own?.policy ? <PolicyNote policy={own.policy} /> : null}
              {account && own ? (
                account.canManage ? (
                  <RuleToggle
                    value={own.rule}
                    takes={own.ability.takes}
                    label={item.title}
                    disabled={busy}
                    policy={own.policy}
                    onPick={(rule) => onPick(account, rule === own.rule ? [] : [{ id: own.ability.id, rule, api: item.api }])}
                  />
                ) : (
                  <RuleChip rule={effectiveRule(own.rule, own.policy)} className="h-5.5 px-1.5" />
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
      </ul>
    </div>
  );
}

/** " · 2 set by your workspace", for a group some of whose tools the workspace holds. */
function heldLine(account: Account, items: readonly { api: string }[]): string {
  const held = items.filter((item) => toolRule(account, item.api)?.policy).length;
  return held ? ` · ${held} set by your workspace` : "";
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
