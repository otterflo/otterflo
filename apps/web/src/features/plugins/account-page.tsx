import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenuItem, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { FactList } from "@otterflo/ui/components/fact-list";
import { PageBody, ThingHead } from "@otterflo/ui/components/page-body";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { usePageAbout } from "@/features/chats/beside/about";
import { DidNotLoad, ToolPage } from "@/features/tools/tool-page";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { isApiError } from "@/lib/http/errors";
import { at, idFromSlug } from "@/lib/links";
import { usePageKey } from "@/lib/page-keys";
import { useView } from "@/lib/theme/view";
import { dayTitle } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { accountPatch, type RuleChange } from "./abilities";
import { ChangedTime, RulesChangeHead, useAccountHistory } from "./account-history";
import { AccountMenu, AnotherAccountItems, useAccountActs, type AccountActs, type AnotherAccount } from "./account-menu";
import { accountQuery, useSaveAccount, useSetPolicyApp } from "./api";
import { connectedBy, unsaid } from "./connected";
import { appFacts } from "./discover/app-facts";
import { Fold, MissingPlugin, Notice } from "./discover/page-bits";
import { WorkspacePolicyPanel } from "./discover/policy-panel";
import { discoverAt } from "./discover/routes";
import { cantSeeLine, providerLine } from "./format";
import { LatelySection } from "./lately-section";
import { MoreToConnect } from "./more-to-connect";
import { ProviderTile } from "./provider-tile";
import { rulesKey, undoRules } from "./rule-changes";
import { AccountRules } from "./rules-card";
import { isForEveryone } from "./sharing";
import { UsedByPicker } from "./sharing-picker";
import { RoutineStarts, useRoutineIdeas } from "./start-routines";
import { startersFor } from "./starters";
import type { Account, AppPage, Plugin } from "./types";
import { UsedByList, useUsedByChoices } from "./used-by";

/*
 * An app's account: what agents may do with it, what they did with it lately, who can use it, and folded
 * away under that the rest there is to know. Its place is its app's page, with `?account=`.
 */

/** An account's own address, `/plugins/accounts/{name}-{id}`, which people and agents hand out. It leads to the app's page. */
export function AccountPage() {
  const params = useParams({ strict: false }) as { account?: string };
  const navigate = useNavigate();
  const accountId = idFromSlug(params.account) ?? "";
  const account = useQuery({ ...accountQuery(accountId), enabled: Boolean(accountId) });
  const provider = account.data?.provider;
  useEffect(() => {
    if (provider) void navigate({ ...discoverAt.app(provider), search: { account: accountId }, replace: true });
  }, [provider, accountId]);

  if (!accountId || isApiError(account.error, "not_found")) return <MissingPlugin />;
  if (account.isError) return <AccountDidNotLoad error={account.error} onRetry={() => void account.refetch()} />;
  return <AccountLoading />;
}

type Tile = Pick<Plugin, "provider" | "providerName" | "group">;

const tileOf = ({ provider, providerName, group }: Tile) => ({ provider, name: providerName, group });

/** Its name and its logo are known from the list before it is read. */
export function AccountLoading({ plugin }: { plugin?: Tile & Pick<Plugin, "name"> }) {
  return (
    <ToolPage places={plugin ? [{ icon: <ProviderTile {...tileOf(plugin)} size={16} />, label: plugin.name }] : []}>
      <PageBody aria-busy="true" aria-label="Loading the account">
        {plugin ? (
          <ThingHead picture={<ProviderTile {...tileOf(plugin)} size={56} />} name={plugin.name}>
            <Skeleton className="my-1 h-2.5 w-36" />
          </ThingHead>
        ) : (
          <div className="flex items-center gap-4">
            <Skeleton className="size-14 rounded-2xl" />
            <span className="flex flex-col gap-3">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-2.5 w-36" />
            </span>
          </div>
        )}
        <Skeleton className="mt-8 mb-3 h-3.5 w-40" />
        {[180, 220, 150, 240, 190].map((width) => (
          <div key={width} className="flex h-11 items-center justify-between gap-3 px-5">
            <Skeleton className="h-2.5" style={{ width }} />
            <Skeleton className="h-2.5 w-24" />
          </div>
        ))}
      </PageBody>
    </ToolPage>
  );
}

export function AccountDidNotLoad({ plugin, error, onRetry }: { plugin?: Tile & Pick<Plugin, "name">; error: unknown; onRetry: () => void }) {
  return (
    <ToolPage places={plugin ? [{ icon: <ProviderTile {...tileOf(plugin)} size={16} />, label: plugin.name }] : []}>
      <DidNotLoad icon={plugin ? <ProviderTile {...tileOf(plugin)} size={48} /> : null} title="Can’t open this account" error={error} onRetry={onRetry} />
    </ToolPage>
  );
}

/**
 * The chat beside the page is about the account, from when its name is known. A new one works in the first
 * team folder that uses it and that this person is in, or in none where everyone uses it.
 */
export function useAccountAbout(account: Pick<Plugin, "id" | "name" | "usedBy"> | null | undefined): void {
  const { workspace } = useActiveWorkspace();
  const teams = useUsedByChoices(workspace.id).teams ?? [];
  const usedBy = account?.usedBy ?? [];
  const folder = isForEveryone(usedBy, teams) ? null : usedBy.map((entry) => teams.find((team) => team.id === entry.teamId && team.isMember && !entry.folder)?.rootId).find(Boolean);
  usePageAbout(account ? { kind: "account", id: account.id, label: account.name, placeholder: `Ask about ${account.name}` } : null, folder);
}

export interface AccountViewProps {
  account: Account;
  /** Every account of the app that this person sees, itself with them. */
  accounts: readonly Plugin[];
  /** What the catalog knows of the app. The page doesn't wait for it. */
  app: AppPage | undefined;
  /** One more account of the app, as this person can get one. */
  another: readonly AnotherAccount[];
  /** Somebody's request for the app. */
  request: ReactNode;
  onAsk: () => void;
}

export function AccountView({ account, accounts, app, another, request, onAsk }: AccountViewProps) {
  const { workspace, me } = useActiveWorkspace();
  const detailed = useView() === "detailed";
  const now = useNow(60_000);
  const acts = useAccountActs(account);
  const save = useSaveAccount(workspace.id, account.id);
  const { state, change, onBack } = useAccountHistory(account);
  const { teams } = useUsedByChoices(workspace.id);
  const shared = account.owner.kind === "workspace";
  const usedBy = account.usedBy ?? [];
  const everyone = shared && isForEveryone(usedBy, teams ?? []);
  const triggers = account.triggers ?? [];
  const ideas = useRoutineIdeas({
    starters: startersFor({ kind: "account", triggers }),
    teamIds: shared && !everyone ? usedBy.filter((entry) => !entry.folder).map((entry) => entry.teamId) : null,
    accountId: account.id,
  });

  const setRules = (changes: RuleChange[]) => {
    if (changes.length) save.mutate(accountPatch(changes, account), { onError: (error) => toast.error("Couldn’t change the rule", { description: failureText(error, "Try again in a moment.") }) });
  };
  // A change of rules is shown at the rules, which are at the page's beginning.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (change) body.current?.scrollTo({ top: 0 });
  }, [change?.key]);

  const back = change && account.canManage ? undoRules(change.rules, account) : null;

  const tile = tileOf(account);
  const by = connectedBy(account.createdBy, me.user.id);
  const changedAt = account.changedAt;
  return (
    <ToolPage
      places={[
        {
          icon: <ProviderTile {...tile} size={16} />,
          label: account.name,
          menu: accounts.length > 1 ? <AccountsMenu accounts={accounts} shownId={account.id} another={another} /> : undefined,
        },
      ]}
      actions={
        <>
          {changedAt ? (
            <ChangedTime
              at={changedAt}
              by={account.ruleChanges?.find((line) => line.at === changedAt)?.by}
              viewerId={me.user.id}
              open={state.open}
              onClick={() => (state.open ? state.close() : state.show(rulesKey(changedAt)))}
            />
          ) : null}
          <AccountMenu account={account} acts={acts} ideas={ideas} another={another} />
        </>
      }
    >
      <PageBody ref={body}>
        {change ? <RulesChangeHead change={change} onBack={onBack} busy={save.isPending} onUndo={back ? () => setRules(back) : null} /> : null}
        <ThingHead picture={<ProviderTile {...tile} size={56} />} name={account.name} action={<UsedByPicker account={account} />}>
          {unsaid(account).map((fact) => (
            <span key={fact}>{fact}</span>
          ))}
          {by ? <span>{detailed ? `${by} ${atDay(account.connectedAt ?? account.createdAt, now)}` : by}</span> : null}
        </ThingHead>
        <Standing account={account} acts={acts} asked={Boolean(app?.entry.requested?.mine)} onAsk={onAsk} />
        {request ? <div className="mt-5">{request}</div> : null}
        <div className="mt-6 flex min-w-0 flex-col gap-6">
          <AccountRules account={account} picked={change?.at ?? null} onChange={setRules} />
          <LatelySection pluginId={account.id} onHistory={() => state.show()} changed={Boolean(changedAt)} />
          <MoreToConnect />
          <div className="flex min-w-0 flex-col">
            {shared ? (
              <Fold label="Who can use it">
                <WhoCanUseIt account={account} onChange={(next) => save.mutate({ usedBy: next }, { onError: (error) => toast.error("Couldn’t change who can use it", { description: failureText(error, "Try again in a moment.") }) })} />
              </Fold>
            ) : null}
            {triggers.length ? (
              <Fold label="Starts routines on">
                <RoutineStarts events={triggers} ideas={ideas} />
              </Fold>
            ) : null}
            <Fold label="Details">
              <Details account={account} app={app} now={now} />
            </Fold>
            {app?.policy && workspace.role !== "member" ? (
              <Fold label={`Your workspace’s rules for ${account.providerName}`}>
                <WorkspacePolicyPanel workspaceId={workspace.id} workspaceName={workspace.name} appKey={account.provider} appName={account.providerName} policy={app.policy} apis={app.apis} />
              </Fold>
            ) : null}
          </div>
        </div>
      </PageBody>
      {acts.dialogs}
    </ToolPage>
  );
}

/** "on December 3", "today": the day in a sentence. */
function atDay(iso: string, now: Date): string {
  const day = dayTitle(iso, now);
  return day === "Today" ? "today" : `on ${day}`;
}

/** The app's other accounts, behind the name in the top row. */
function AccountsMenu({ accounts, shownId, another }: { accounts: readonly Plugin[]; shownId: string; another: readonly AnotherAccount[] }) {
  return (
    <>
      {accounts.map((each) => (
        <DropdownMenuItem key={each.id} aria-current={each.id === shownId || undefined} render={<Link {...discoverAt.app(each.provider)} search={{ account: each.id }} />}>
          <ProviderTile {...tileOf(each)} size={16} />
          <span className="min-w-0 flex-1 truncate">{each.name}</span>
          {each.status === "needs_reconnect" ? <span className="text-xs text-destructive">Sign in again</span> : each.status === "paused" ? <span className="text-xs text-muted-foreground">Paused</span> : null}
          {each.id === shownId ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} aria-hidden /> : null}
        </DropdownMenuItem>
      ))}
      {another.length ? <DropdownMenuSeparator /> : null}
      <AnotherAccountItems another={another} />
    </>
  );
}

/** Why agents can't use it now, and the one thing that helps. Nothing while all is well. */
function Standing({ account, acts, asked, onAsk }: { account: Account; acts: AccountActs; asked: boolean; onAsk: () => void }) {
  const { workspace } = useActiveWorkspace();
  const keys = usePageKey("mod+enter");
  const policy = useSetPolicyApp(workspace.id);
  if (account.status === "connected") return null;
  const paused = account.status === "paused";
  const words = paused
    ? `Paused: your workspace doesn’t allow ${account.providerName} right now, so agents can’t use it. Its rules stay as they are.`
    : (account.statusMessage ?? `${account.providerName} needs somebody to sign in again before agents can use it.`);
  const help = !paused && account.canManage ? acts.blocked : !paused ? "Ask whoever connected it, or an owner or admin, to sign in again." : null;
  const allow = () =>
    policy.mutate(
      { key: account.provider, input: { allowed: true } },
      { onError: (error) => toast.error(`Couldn’t allow ${account.providerName}`, { description: failureText(error, "Try again in a moment.") }) },
    );
  const action = () => {
    if (paused && workspace.role === "member") {
      return (
        <Button variant="outline" size="sm" disabled={asked} onClick={onAsk}>
          {asked ? "Asked" : "Ask for it"}
        </Button>
      );
    }
    if (paused) {
      return (
        <Button variant="outline" size="sm" loading={policy.isPending} onClick={allow}>
          Allow it again
        </Button>
      );
    }
    if (!account.canManage || acts.blocked) return null;
    return acts.direct ? (
      <Button shortcut={keys} loading={acts.testing} onClick={acts.test}>
        Test again
      </Button>
    ) : (
      <Button shortcut={keys} onClick={acts.signInAgain}>
        Sign in again
      </Button>
    );
  };
  return (
    <Notice broken={!paused} action={action()}>
      {words}
      {help ? <span className="text-muted-foreground"> {help}</span> : null}
    </Notice>
  );
}

/** Its team folders, a row each, and what that means for the agents that work in them. */
function WhoCanUseIt({ account, onChange }: { account: Account; onChange: (next: NonNullable<Account["usedBy"]>) => void }) {
  const { workspace } = useActiveWorkspace();
  const cantSee = cantSeeLine(account.cantSee);
  return (
    <>
      <UsedByList value={account.usedBy ?? []} workspaceId={workspace.id} canManage={account.canManage} onChange={onChange} />
      <p className="text-sm text-muted-foreground">
        The people of these team folders use it in their chats and routines, and so do agents at work on a task there. Every agent goes by the same rules.{cantSee ? ` ${cantSee}` : null}
      </p>
    </>
  );
}

function Details({ account, app, now }: { account: Account; app: AppPage | undefined; now: Date }) {
  const { me } = useActiveWorkspace();
  const { createdBy, routinesUsing } = account;
  const day = atDay(account.connectedAt ?? account.createdAt, now);
  return (
    <FactList
      rows={[
        { label: "Account", value: `${providerLine(account.providerName, account.accountKind)}, ${account.handle}` },
        { label: "Connected", value: createdBy ? `By ${createdBy.userId === me.user.id ? "you" : createdBy.name} ${day}` : day },
        {
          label: "Routines",
          value: routinesUsing.length ? (
            <>
              {routinesUsing.map((routine, index) => (
                <span key={routine.id}>
                  {index ? ", " : null}
                  <Link {...at.routine(routine)} className="rounded-sm text-link outline-none hover:underline focus-visible:underline">
                    {routine.name}
                  </Link>
                </span>
              ))}
              <span className="text-muted-foreground">. {routinesUsing.length === 1 ? "It pauses" : "They pause"} when it is disconnected.</span>
            </>
          ) : null,
        },
        ...(app ? appFacts(app) : []),
      ]}
    />
  );
}
