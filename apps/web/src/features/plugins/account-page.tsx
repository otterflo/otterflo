import { useState, type ReactNode } from "react";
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import {
  ArrowLeft01Icon,
  Cancel01Icon,
  Clock01Icon,
  HugeiconsIcon,
  LockIcon,
  MagicWand01Icon,
  MoreHorizontalIcon,
  PlayIcon,
  Shield01Icon,
  Tick02Icon,
  Unlink03Icon,
  UserMultipleIcon,
  ViewIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at, idFromSlug } from "@/lib/links";
import { useCanonicalAddress } from "@/lib/use-canonical-address";
import { timeAgo } from "@/features/chats/format";
import { accountQuery, actionsQuery, catalogQuery, pluginsApi, useDisconnectAccount, useUpdateAccount } from "./api";
import { ConnectDialog, type ConnectStart } from "./connect-dialog";
import { accountByline, accountFacts, actionOutcome, actionPlace, cantSeeLine, disconnectLine, reconnectBlock } from "./format";
import { openBlankTab } from "./hand-off";
import { verdict } from "./imap";
import { OwnerChip, StatusWord } from "./plugin-bits";
import { ProviderTile } from "./provider-tile";
import { AbilitiesHeading, AbilityRows } from "./rules";
import { UsedByList } from "./used-by";
import type { Account, PluginAction } from "./types";

/*
 * A connected account (W122): who it is and whose, Reconnect, the summary line; what agents may
 * do and who can use it side by side; its recent agent actions; Disconnect, which says how many
 * routines pause (default 8: allowed, they pause, owners get an Inbox item).
 */

/** The settings column for a plugin's own page: 896 wide, centered, sections 24 apart. */
export function PluginColumn({ children }: { children: ReactNode }) {
  return (
    <ShortcutScope page className="flex flex-1 flex-col items-center px-6 pt-8 pb-16">
      <div className="flex w-full max-w-[896px] min-w-0 flex-col gap-6">{children}</div>
    </ShortcutScope>
  );
}

/** "‹ Plugins", above the account. */
export function BackToPlugins() {
  return (
    <Link
      {...at.settings("plugins")}
      className="flex h-4.5 w-fit items-center gap-1.5 pl-0.5 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
    >
      <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      Plugins
    </Link>
  );
}

export function AccountPage() {
  const params = useParams({ strict: false }) as { account?: string };
  const accountId = idFromSlug(params.account) ?? "";
  const account = useQuery({ ...accountQuery(accountId), enabled: Boolean(accountId) });
  useCanonicalAddress(account.data ? at.pluginAccount(account.data) : null, account.data ? params.account === at.pluginAccount(account.data).params?.account : true);

  if (!accountId || account.isError) {
    const gone = !accountId || isApiError(account.error, "not_found");
    return (
      <PluginColumn>
        <BackToPlugins />
        <div className="flex flex-col items-center gap-2 rounded-lg border border-border px-6 py-12 text-center">
          <h1 className="text-md font-semibold">{gone ? "This account isn’t here" : "Can’t open this account"}</h1>
          <p className="max-w-96 text-xs text-muted-foreground">
            {gone ? "It was disconnected, or it isn’t one you can see." : account.error instanceof Error ? account.error.message : null}
          </p>
          {!gone ? (
            <Button variant="outline" size="sm" onClick={() => void account.refetch()}>
              Try again
            </Button>
          ) : null}
        </div>
      </PluginColumn>
    );
  }
  if (!account.data) return <AccountSkeleton />;
  return <AccountView account={account.data} />;
}

export function AccountView({ account }: { account: Account }) {
  const { workspace, me } = useActiveWorkspace();
  const update = useUpdateAccount(workspace.id);
  const [reconnecting, setReconnecting] = useState<ConnectStart | null>(null);
  const [testing, setTesting] = useState(false);
  const direct = account.via === "direct";
  const catalog = useQuery({ ...catalogQuery(workspace.id), enabled: !direct && account.canManage });
  // A provider that isn't in the catalog now (its connector removed, until it's back): no sign-in to send people to.
  const blocked = direct ? null : reconnectBlock(account, catalog.data);
  // A mailbox on Otterflo's own client has no sign-in to redo: Test again checks what is saved.
  const testAgain = async () => {
    setTesting(true);
    try {
      const result = await pluginsApi.test(account.id);
      const said = verdict(result);
      if (result.ok) toast.success("All good", { description: "Signed in, found the inbox and can send." });
      else toast.error("A check failed", { description: said.text });
    } catch (error) {
      toast.error("The test didn't run", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setTesting(false);
    }
  };
  const facts = accountFacts(account, me.user.id);
  const cantSee = cantSeeLine(account.cantSee);
  return (
    <PluginColumn>
      <BackToPlugins />
      <section aria-label={account.handle} className="flex flex-col rounded-lg border border-border bg-background">
        <div className="flex items-center gap-3 p-4">
          <ProviderTile provider={account.provider} name={account.providerName} size={36} />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex min-w-0 items-center gap-2">
              <h1 className="truncate text-sm font-semibold text-foreground">{account.handle}</h1>
              <AccountStatus account={account} />
            </div>
            <p className="truncate text-xs text-muted-foreground">{accountByline(account, workspace.name, me.user.id)}</p>
          </div>
          <OwnerChip owner={account.owner} viewerId={me.user.id} workspace={workspace} />
          {account.canManage ? (
            direct ? (
              <Button variant="outline" loading={testing} onClick={() => void testAgain()}>
                Test again
              </Button>
            ) : (
              <Button
                variant="outline"
                disabled={!!blocked}
                title={blocked ?? undefined}
                onClick={() =>
                  // The tab opens on the click; the dialog points it at the provider.
                  setReconnecting({ kind: "reconnect", account, tab: openBlankTab() })
                }
              >
                Reconnect
              </Button>
            )
          ) : null}
          {account.canManage ? <AccountMenu account={account} /> : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 rounded-b-lg border-t border-border bg-sidebar px-4 py-2.5">
          {facts.map((fact) => (
            <span key={fact.key} className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <HugeiconsIcon icon={FACT_ICONS[fact.key]} strokeWidth={1.75} aria-hidden className="size-3.75 shrink-0" />
              {fact.text}
            </span>
          ))}
        </div>
      </section>
      {account.statusMessage && account.status !== "connected" ? (
        <p className="-mt-3 pl-0.5 text-xs text-warning">{account.statusMessage}</p>
      ) : null}
      {blocked && account.canManage && account.status !== "connected" ? <p className="-mt-3 pl-0.5 text-xs text-muted-foreground">{blocked}</p> : null}

      <div className="flex items-start gap-5">
        <section aria-label="What agents may do" className="flex min-w-0 flex-1 basis-0 flex-col gap-2">
          <AbilitiesHeading strong className="pl-0.5" />
          <AbilityRows account={account} workspaceId={workspace.id} />
        </section>
        {account.owner.kind === "workspace" ? (
          <section aria-label="Who can use it" className="flex w-85 shrink-0 flex-col gap-2">
            <h2 className="pl-0.5 text-sm font-semibold text-foreground">Who can use it</h2>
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
          </section>
        ) : null}
      </div>

      <RecentActions accountId={account.id} viewerId={me.user.id} />

      {account.canManage ? <DisconnectCard account={account} /> : null}
      <ConnectDialog start={reconnecting} onClose={() => setReconnecting(null)} />
    </PluginColumn>
  );
}

const FACT_ICONS: Record<"reads" | "changes" | "people" | "used", IconSvgElement> = {
  reads: ViewIcon,
  changes: Shield01Icon,
  people: UserMultipleIcon,
  used: Clock01Icon,
};

function AccountStatus({ account }: { account: Account }) {
  if (account.status === "connected") return <StatusWord tone="success">Connected</StatusWord>;
  if (account.status === "needs_reconnect") return <StatusWord tone="warning">Needs reconnecting</StatusWord>;
  return <StatusWord tone="muted">Disconnected</StatusWord>;
}

function AccountMenu({ account }: { account: Account }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="More" />}>
          <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem variant="destructive" onClick={() => setConfirming(true)}>
            Disconnect
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DisconnectConfirm account={account} open={confirming} onOpenChange={setConfirming} />
    </>
  );
}

/** Recent agent actions: the newest five, each with where it ran and how it went. */
function RecentActions({ accountId, viewerId }: { accountId: string; viewerId: string }) {
  const actions = useQuery(actionsQuery(accountId));
  if (actions.isPending) return <Skeleton className="h-40 w-full rounded-lg" />;
  if (actions.isError) return null;
  return (
    <section aria-label="Recent agent actions" className="flex flex-col gap-2">
      <h2 className="pl-0.5 text-sm font-semibold text-foreground">Recent agent actions</h2>
      {actions.data.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border-focus/60 px-4 py-5 text-center text-xs text-muted-foreground">No agent has used it yet.</p>
      ) : (
        <ul className="flex flex-col rounded-lg border border-border">
          {actions.data.map((action) => (
            <ActionRow key={action.id} action={action} viewerId={viewerId} />
          ))}
        </ul>
      )}
    </section>
  );
}

const OUTCOME_STYLE = {
  success: { chip: "bg-success/8 text-success", icon: Tick02Icon },
  muted: { chip: "bg-muted text-muted-foreground", icon: PlayIcon },
  agent: { chip: "bg-agent-tint text-agent-foreground", icon: Clock01Icon },
  destructive: { chip: "bg-destructive/6 text-destructive", icon: Cancel01Icon },
} as const;

export function ActionRow({ action, viewerId }: { action: PluginAction; viewerId: string }) {
  const outcome = actionOutcome(action, viewerId);
  const style = OUTCOME_STYLE[outcome.tone];
  return (
    <li className="flex h-13 shrink-0 items-center gap-3 border-b border-border px-4 last:border-b-0">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-agent-tint">
        <HugeiconsIcon icon={MagicWand01Icon} strokeWidth={1.5} aria-hidden className="size-3 text-agent" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium text-foreground">{action.summary}</span>
        <span className="truncate text-xs text-muted-foreground">{actionPlace(action)}</span>
      </span>
      {/* Wide enough for "Alex Morgan said yes": a longer name truncates, never the verb's chip column. */}
      <span className="flex w-40 shrink-0">
        <span className={cn("flex h-5.5 max-w-full items-center gap-1.25 rounded-[11px] px-2 text-xs font-medium", style.chip)}>
          <HugeiconsIcon icon={style.icon} strokeWidth={2.6} aria-hidden className={cn("size-2.75 shrink-0", outcome.tone === "muted" && "fill-current")} />
          <span className="truncate">{outcome.text}</span>
        </span>
      </span>
      <span className="w-21 shrink-0 text-right text-xs text-muted-foreground">{timeAgo(action.at)}</span>
    </li>
  );
}

function DisconnectCard({ account }: { account: Account }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <section aria-label={`Disconnect ${account.handle}`} className="flex items-center gap-4 rounded-lg border border-border p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <h2 className="truncate text-sm font-semibold text-foreground">Disconnect {account.handle}</h2>
        <p className="text-xs text-muted-foreground">{disconnectLine(account)}</p>
      </div>
      <Button variant="outline" className="h-8 border-destructive/25 text-destructive hover:bg-destructive/8" onClick={() => setConfirming(true)}>
        <HugeiconsIcon icon={Unlink03Icon} strokeWidth={1.8} data-icon="inline-start" className="size-3.5" />
        Disconnect
      </Button>
      <DisconnectConfirm account={account} open={confirming} onOpenChange={setConfirming} />
    </section>
  );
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
          <AlertDialogTitle>Disconnect {account.handle}?</AlertDialogTitle>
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
                  toast.success(`${account.handle} is disconnected`, {
                    description: answer.pausedRoutines.length ? `${answer.pausedRoutines.length === 1 ? "1 routine" : `${answer.pausedRoutines.length} routines`} paused.` : undefined,
                  });
                  void navigate(at.settings("plugins"));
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

function AccountSkeleton() {
  return (
    <PluginColumn>
      <Skeleton className="h-4.5 w-20" />
      <Skeleton className="h-27 w-full rounded-lg" />
      <div className="flex gap-5">
        <Skeleton className="h-64 flex-1 rounded-lg" />
        <Skeleton className="h-40 w-85 rounded-lg" />
      </div>
    </PluginColumn>
  );
}
