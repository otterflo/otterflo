import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { DidNotLoad, ToolPage } from "@/features/tools/tool-page";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { isApiError } from "@/lib/http/errors";
import { AccountDidNotLoad, AccountLoading, AccountView, useAccountAbout } from "../account-page";
import type { AnotherAccount } from "../account-menu";
import { accountQuery, appPageQuery, pluginsQuery, useApproveRequest, useDeclineRequest } from "../api";
import { useConnecting } from "../connecting";
import { connectAction, type Role } from "../format";
import { entryOffer } from "../home";
import type { AppPage as AppPageData, CatalogEntry, PluginRequest } from "../types";
import { rulesAccounts } from "./app-rules";
import { AppView } from "./app-view";
import { MissingPlugin } from "./page-bits";
import { AskForAppDialog } from "./request-app-dialog";
import { RequestBanner } from "./request-banner";
import { discoverAt, type AppSearch } from "./routes";

/** The request the page answers: `?request=`'s, else the newest open one. */
export function pageRequest(requests: readonly PluginRequest[], wanted: string | undefined): PluginRequest | null {
  return (wanted ? requests.find((request) => request.id === wanted) : undefined) ?? requests.find((request) => !request.declinedAt) ?? requests[0] ?? null;
}

/** An app's page. With an account connected it is the account's: the one the address names, else the app's first. */
export function AppPage() {
  const { provider = "" } = useParams({ strict: false }) as { provider?: string };
  // Another app is another page: nothing of the last one stays open on it.
  return <App key={provider} provider={provider} />;
}

function App({ provider }: { provider: string }) {
  const { workspace, me } = useActiveWorkspace();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as AppSearch;
  const plugins = useQuery(pluginsQuery(workspace.id));
  const accounts = rulesAccounts(plugins.data ?? [], provider, me.user.id);
  const accountId = search.account ?? accounts[0]?.id;
  const listed = accounts.find((plugin) => plugin.id === accountId);
  const read = useQuery({ ...accountQuery(accountId ?? ""), enabled: accountId !== undefined });
  const account = read.data;
  // Every tool of the app, none left out.
  const page = useQuery(appPageQuery(workspace.id, provider, true));
  const app = page.data;
  const { connect, ask, request, dialogs } = useAppConnecting(app);

  // An account of another app: that app's page has it.
  const elsewhere = account && account.provider !== provider ? account.provider : null;
  useEffect(() => {
    if (elsewhere) void navigate({ ...discoverAt.app(elsewhere), search: { account: accountId }, replace: true });
  }, [elsewhere, accountId]);

  useAccountAbout(account ? (elsewhere || account.status === "disconnected" ? null : account) : read.isError ? null : listed);

  const view = () => {
    if (accountId !== undefined) {
      if (isApiError(read.error, "not_found")) return <MissingPlugin />;
      if (account && !elsewhere && account.status !== "disconnected") {
        return <AccountView key={account.id} account={account} accounts={accounts} app={app} another={app ? anotherAccount(app.entry, workspace.role, { connect, ask }) : []} request={request} onAsk={ask} />;
      }
      if (!account && read.isError) return <AccountDidNotLoad plugin={listed} error={read.error} onRetry={() => void read.refetch()} />;
      if (!account || elsewhere) return <AccountLoading plugin={listed} />;
    } else if (plugins.isPending) {
      return <AccountLoading />;
    } else if (plugins.isError && !plugins.data) {
      return <AppDidNotLoad error={plugins.error} onRetry={() => void plugins.refetch()} />;
    }
    if (app) return <AppView app={app} gone={account?.name ?? null} request={request} onConnect={connect} onAsk={ask} />;
    if (isApiError(page.error, "not_found")) return <MissingPlugin />;
    if (page.isError) return <AppDidNotLoad error={page.error} onRetry={() => void page.refetch()} />;
    return <AccountLoading />;
  };
  return (
    <>
      {view()}
      {dialogs}
    </>
  );
}

function AppDidNotLoad({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <ToolPage places={[]}>
      <DidNotLoad icon={null} title="Can’t load this app" error={error} onRetry={onRetry} />
    </ToolPage>
  );
}

/** Connecting the app from its page, asking for it, and answering who asked. */
function useAppConnecting(app: AppPageData | undefined) {
  const { workspace, me } = useActiveWorkspace();
  const role = workspace.role as Role;
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as AppSearch;
  const { start, dialogs } = useConnecting();
  const decline = useDeclineRequest(workspace.id);
  const approve = useApproveRequest(workspace.id);
  const [asking, setAsking] = useState(false);
  const request = app ? pageRequest(app.requests, search.request) : null;
  const name = app?.entry.name ?? "it";

  const connect = (answering: PluginRequest | null = null, owner?: "me") => {
    if (!app) return;
    const go = () =>
      start(app.entry, {
        ...(answering ? { request: { id: answering.id, by: answering.requestedBy.name, team: answering.team ?? null } } : {}),
        ...(owner ? { owner } : {}),
      });
    // Approving a request for an app that the workspace doesn't allow allows it first.
    if (answering && app.policy && !app.policy.allowed) {
      approve.mutate(answering.id, { onSuccess: go, onError: (error) => toast.error(`Couldn’t allow ${name}`, { description: failureText(error, "Try again in a moment.") }) });
      return;
    }
    go();
  };

  // `?connect=1` opens the dialog once the page is here, and leaves the address.
  const answered = useRef(false);
  useEffect(() => {
    if (!search.connect) answered.current = false;
    if (!search.connect || !app || answered.current) return;
    answered.current = true;
    if (connectAction(app.entry, role)) connect(request && !request.declinedAt ? request : null, search.owner);
    void navigate({ to: ".", search: (previous: AppSearch) => ({ ...previous, connect: undefined, owner: undefined }), replace: true });
  }, [search.connect, app]);

  return {
    connect: () => connect(),
    ask: () => setAsking(true),
    request:
      app && request ? (
        <RequestBanner
          request={request}
          viewerId={me.user.id}
          canManage={role !== "member" && Boolean(connectAction(app.entry, role))}
          declining={decline.isPending}
          approving={approve.isPending}
          onDecline={() =>
            decline.mutate(request.id, {
              onSuccess: () => toast.success("Declined", { description: `${request.requestedBy.name || "They"} will see it on the ${name} page.` }),
              onError: (error) => toast.error("Couldn’t decline it", { description: failureText(error, "Try again in a moment.") }),
            })
          }
          onApprove={() => connect(request)}
        />
      ) : null,
    dialogs: (
      <>
        {app ? <AskForAppDialog entry={app.entry} open={asking} onClose={() => setAsking(false)} /> : null}
        {dialogs}
      </>
    ),
  };
}

/** One more account of the app, as this person can get one: they connect it, or ask an owner or admin. */
export function anotherAccount(entry: CatalogEntry, role: Role, { connect, ask }: { connect: () => void; ask: () => void }): AnotherAccount[] {
  if (entry.allowed === false) return [];
  const connects = entryOffer(entry, role, undefined).kind === "connect";
  if (role !== "member") return connects ? [{ label: `Connect another ${entry.name}`, onClick: connect }] : [];
  const asked = Boolean(entry.requested?.mine);
  return [
    ...(connects ? [{ label: `Connect your own ${entry.name}`, onClick: connect }] : []),
    { label: asked ? "Asked an admin" : "Ask an admin for another", onClick: ask, disabled: asked },
  ];
}
