import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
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
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import {
  ArrowLeft01Icon,
  Calendar03Icon,
  FlashIcon,
  HugeiconsIcon,
  LockIcon,
  AgentSparkleIcon,
  MoreHorizontalIcon,
  Unlink03Icon,
  UserIcon,
  UserMultipleIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at, idFromSlug } from "@/lib/links";
import { WindowDragRow } from "@/shell/window-chrome";
import { firstName, plural } from "@/features/chats/format";
import { startNewChatWith } from "@/features/chats/new-chat-text";
import { RenameAccountDialog } from "./account-name";
import { SharingPicker } from "./sharing-picker";
import { accountQuery, catalogQuery, pluginsApi, useDisconnectAccount, useUpdateAccount } from "./api";
import { ConnectDialog, type ConnectStart } from "./connect-dialog";
import { discoverAt } from "./discover/routes";
import { cantSeeLine, disconnectLine, providerLine, reconnectBlock, usedByLine } from "./format";
import { openBlankTab } from "./hand-off";
import { verdict } from "./imap";
import { StatusWord } from "./plugin-bits";
import { LatelyList, PluginBody, StartRoutine, type PluginFact } from "./plugin-page";
import { ProviderTile } from "./provider-tile";
import { startersFor } from "./starters";
import { UsedByList } from "./used-by";
import type { Account } from "./types";

/*
 * An app account's page in the Plugins activity (W142b, W122; contracts/plugins.md, "A plugin's
 * page"): who it is and whose, Use in a chat; what it can do as reads, changes and triggers, one
 * rule per group; Lately and the starter routines of its triggers; then who can use it and
 * Disconnect, which says how many routines pause (default 8).
 */

/** A centered column for plugin setup before the account is connected. */
export function PluginColumn({ children }: { children: ReactNode }) {
  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col">
      <WindowDragRow className="border-b border-border" />
      <PluginBody>{children}</PluginBody>
    </ShortcutScope>
  );
}

/** "‹ Plugins", above a plugin form. */
export function BackToPlugins() {
  return (
    <Link
      {...at.plugins()}
      search={{}}
      className="flex h-4.5 w-fit items-center gap-1.5 pl-0.5 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
    >
      <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      Plugins
    </Link>
  );
}

/**
 * An account's address (`/plugins/accounts/{handle}-{id}`): the account opens on its app's page,
 * picked there, with everything its own page had (2026-12-19). Old links, the side panel's rows
 * and agents' links keep working.
 */
export function AccountPage() {
  const params = useParams({ strict: false }) as { account?: string };
  const navigate = useNavigate();
  const accountId = idFromSlug(params.account) ?? "";
  const account = useQuery({ ...accountQuery(accountId), enabled: Boolean(accountId) });
  const provider = account.data?.provider ?? null;
  useEffect(() => {
    if (!provider) return;
    void navigate({ ...discoverAt.app(provider), search: { account: accountId }, replace: true });
  }, [provider, accountId]);

  if (!accountId || account.isError) {
    const gone = !accountId || isApiError(account.error, "not_found");
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-background pb-16 text-center">
        <h1 className="text-md font-semibold">{gone ? "This account isn’t here" : "Can’t open this account"}</h1>
        <p className="max-w-96 text-xs text-muted-foreground">
          {gone ? "It was disconnected, or it isn’t one you can see." : account.error instanceof Error ? account.error.message : null}
        </p>
        {gone ? (
          <Link {...at.plugins()} search={{}} className="text-xs text-link hover:underline">
            Back to Plugins
          </Link>
        ) : (
          <Button variant="outline" size="sm" onClick={() => void account.refetch()}>
            Try again
          </Button>
        )}
      </div>
    );
  }
  return <PluginPageSkeleton />;
}

/** The words a new chat starts with (Q6): the account by its name, which the agent picks it by. */
export function inChatText(account: Pick<Account, "name" | "handle" | "providerName">): string {
  return `Use ${account.name} (${account.providerName} · ${account.handle}) to `;
}

/**
 * A connected account on its app's page (2026-12-19; W142b, W122 before): its name, status and
 * facts, who can use it (P20's picker), Use in a chat and its menu (Rename, Reconnect or Test again, Disconnect); then `rules`,
 * the page's What agents can do for it; its triggers; Lately and starter routines; who can use it
 * and Disconnect.
 */
export function AccountSections({ account, rules }: { account: Account; rules: ReactNode }) {
  const navigate = useNavigate();
  const { workspace, me } = useActiveWorkspace();
  const update = useUpdateAccount(workspace.id);
  const [reconnecting, setReconnecting] = useState<ConnectStart | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [testing, setTesting] = useState(false);
  const direct = account.via === "direct";
  const catalog = useQuery({ ...catalogQuery(workspace.id), enabled: !direct && account.canManage });
  // A provider that isn't in the catalog now (its connector removed, until it's back): no sign-in to send people to.
  const blocked = direct ? null : reconnectBlock(account, catalog.data);
  const triggers = account.triggers ?? [];
  const routines = account.routinesUsing.length;
  const owned = account.owner.kind === "person";
  const mine = owned && account.owner.kind === "person" && account.owner.userId === me.user.id;
  const facts: PluginFact[] = [
    // The account at the provider, under its own name.
    { key: "provider", icon: account.accountKind === "mailbox" ? UserIcon : FlashIcon, text: `${providerLine(account.providerName, account.accountKind)} · ${account.handle}` },
    {
      key: "who",
      icon: UserMultipleIcon,
      text: owned ? (mine ? "Only runs for you" : `Only runs for ${firstName(account.owner.kind === "person" ? account.owner.name : "")}`) : usedByLine(account.usedBy),
    },
    { key: "agents", icon: AgentSparkleIcon, text: "Every agent, same rules" },
    ...(account.createdBy
      ? [{ key: "added", icon: Calendar03Icon as IconSvgElement, text: `Added by ${account.createdBy.userId === me.user.id ? "you" : account.createdBy.name} · ${new Date(account.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` }]
      : []),
  ];
  const testAgain = async () => {
    setTesting(true);
    try {
      const result = await pluginsApi.test(account.id);
      if (result.ok) toast.success("All good", { description: "Signed in, found the inbox and can send." });
      else toast.error("A check failed", { description: verdict(result).text });
    } catch (error) {
      toast.error("The test didn't run", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setTesting(false);
    }
  };
  const cantSee = cantSeeLine(account.cantSee);
  const teamIds = owned ? null : (account.usedBy ?? []).filter((entry) => entry.folder === null).map((entry) => entry.teamId);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <section aria-label={account.name} className="flex min-w-0 flex-wrap items-center gap-3 rounded-[10px] border border-border px-4 py-3">
        <ProviderTile provider={account.provider} name={account.providerName} group={account.group} size={28} />
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
          <div className="flex min-w-0 items-center gap-2.5">
            <h2 title={account.name} className="min-w-0 truncate text-[15px] leading-[22px] font-semibold text-foreground">
              {account.name}
            </h2>
            <AccountStatus account={account} />
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1">
            {facts.map((fact) => (
              <span key={fact.key} className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                <HugeiconsIcon icon={fact.icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
                <span title={fact.text} className="truncate">{fact.text}</span>
              </span>
            ))}
          </div>
          {account.statusMessage && account.status !== "connected" ? <p className="text-xs text-warning">{account.statusMessage}</p> : null}
          {blocked && account.canManage && account.status !== "connected" ? <p className="text-xs text-muted-foreground">{blocked}</p> : null}
        </div>
        <SharingPicker account={account} />
        {account.status === "connected" ? (
          <Button
            variant="outline"
            className="shrink-0"
            onClick={() => {
              startNewChatWith(inChatText(account));
              void navigate(at.chats());
            }}
          >
            Use in a chat
          </Button>
        ) : null}
        {account.canManage ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More" />}>
              <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={() => setRenaming(true)}>Rename</DropdownMenuItem>
              {direct ? (
                <DropdownMenuItem disabled={testing} onClick={() => void testAgain()}>
                  Test again
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  disabled={!!blocked}
                  // The tab opens on the click; the dialog points it at the provider.
                  onClick={() => setReconnecting({ kind: "reconnect", account, tab: openBlankTab() })}
                >
                  Reconnect
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setDisconnecting(true)}>
                Disconnect
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </section>

      {rules}

      {triggers.length ? (
        <section aria-label="Triggers" className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <HugeiconsIcon icon={FlashIcon} strokeWidth={1.8} aria-hidden className="size-3.5 shrink-0 text-foreground" />
            <h3 className="text-xs font-semibold text-foreground">Triggers</h3>
            <span className="text-[12px] leading-4 text-muted-foreground">
              {plural(triggers.length, "event", "events")} that can start a routine{routines ? ` · ${plural(routines, "routine uses", "routines use")} it` : ""}
            </span>
          </div>
          <ul className="flex flex-col overflow-hidden rounded-[10px] border border-border bg-background">
            {triggers.map((trigger) => (
              <li key={trigger.event} title={trigger.hint} className="flex h-11 shrink-0 items-center gap-3 border-b border-border px-3.5 last:border-b-0">
                <span className="min-w-0 flex-1 truncate text-xs text-foreground">{trigger.label}</span>
                <span className="min-w-0 max-w-[50%] truncate text-[12px] leading-4 text-muted-foreground">{trigger.hint}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

    <div className="flex min-w-0 flex-col items-stretch gap-6 @4xl:flex-row @4xl:items-start">
      <LatelyList workspaceId={workspace.id} pluginId={account.id} viewerId={me.user.id} empty="No agent has used it yet." />
      <StartRoutine starters={startersFor({ kind: "account", triggers })} teamIds={teamIds} accountId={account.id} />
    </div>

    <section aria-label="Connection" className="flex min-w-0 flex-col gap-3 @4xl:flex-row @4xl:items-start">
      {account.owner.kind === "workspace" ? (
        <div className="flex min-w-0 flex-1 basis-0 flex-col gap-2">
          <h2 className="text-md font-semibold tracking-[-0.015em] text-foreground">Who can use it</h2>
          <UsedByList
            value={account.usedBy ?? []}
            workspaceId={workspace.id}
            canManage={account.canManage}
            busy={update.isPending}
            onChange={(next) =>
              update.mutate(
                { accountId: account.id, patch: { usedBy: next.map(({ teamId, folder }) => ({ teamId, folder })) } },
                { onError: (error) => toast.error("Couldn't change who can use it", { description: error instanceof Error ? error.message : undefined }) },
              )
            }
          />
          {cantSee ? (
            <p className="flex items-start gap-2 rounded-md bg-sidebar px-3 py-2.5 text-xs text-muted-foreground">
              <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-hidden className="mt-px size-3.5 shrink-0" />
              {cantSee}
            </p>
          ) : null}
        </div>
      ) : null}
      {account.canManage ? (
        <div className="flex min-w-0 flex-1 basis-0 items-center gap-4 rounded-[10px] border border-border p-4 @4xl:mt-7">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <h2 className="truncate text-sm font-semibold text-foreground">Disconnect {account.name}</h2>
            <p className="text-xs text-muted-foreground">{disconnectLine(account)}</p>
          </div>
          <Button variant="outline" className="border-destructive/25 text-destructive hover:bg-destructive/8" onClick={() => setDisconnecting(true)}>
            <HugeiconsIcon icon={Unlink03Icon} strokeWidth={1.8} data-icon="inline-start" className="size-3.5" />
            Disconnect
          </Button>
        </div>
      ) : null}
    </section>
      <ConnectDialog start={reconnecting} onClose={() => setReconnecting(null)} />
      {account.canManage ? <RenameAccountDialog account={account} workspaceId={workspace.id} open={renaming} onOpenChange={setRenaming} /> : null}
      <DisconnectConfirm account={account} open={disconnecting} onOpenChange={setDisconnecting} />
    </div>
  );
}

function AccountStatus({ account }: { account: Account }) {
  if (account.status === "connected") return <StatusWord tone="success">Connected</StatusWord>;
  if (account.status === "needs_reconnect") return <StatusWord tone="warning">Needs reconnecting</StatusWord>;
  // Its app isn't allowed in the workspace right now ("Workspace policy"): back once it is.
  if (account.status === "paused") return <StatusWord tone="muted">Paused · not allowed in this workspace</StatusWord>;
  return <StatusWord tone="muted">Disconnected</StatusWord>;
}

/** The confirm says how many routines pause (W122; default 8). */
function DisconnectConfirm({ account, open, onOpenChange }: { account: Account; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const disconnect = useDisconnectAccount(workspace.id);
  const routines = account.routinesUsing;
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Disconnect {account.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {routines.length === 0
              ? "Agents stop using it now. Approvals waiting on it are canceled."
              : `Agents stop using it now. ${routines.length === 1 ? "1 routine pauses" : `${routines.length} routines pause`} (${routines
                  .slice(0, 3)
                  .map((routine) => routine.name)
                  .join(", ")}${routines.length > 3 ? "…" : ""}), and their owners get an Inbox item.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            loading={disconnect.isPending}
            onClick={() =>
              disconnect.mutate(account.id, {
                onSuccess: (answer) => {
                  onOpenChange(false);
                  toast.success(`${account.name} is disconnected`, {
                    description: answer.pausedRoutines.length ? `${answer.pausedRoutines.length === 1 ? "1 routine" : `${answer.pausedRoutines.length} routines`} paused.` : undefined,
                  });
                  void navigate({ ...at.plugins(), search: {} });
                },
                onError: (error) => toast.error("Couldn't disconnect", { description: error instanceof Error ? error.message : undefined }),
              })
            }
          >
            Disconnect
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function PluginPageSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading the plugin" className="flex flex-1 flex-col bg-background">
      <WindowDragRow className="border-b border-border" />
      <div className="flex flex-col gap-5 px-6 pt-5">
        <div className="flex items-center gap-3.5">
          <Skeleton className="size-9 rounded-lg" />
          <div className="flex flex-col gap-2">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-3 w-72" />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Skeleton className="h-48 rounded-[10px]" />
          <Skeleton className="h-48 rounded-[10px]" />
          <Skeleton className="h-48 rounded-[10px]" />
        </div>
      </div>
    </div>
  );
}
