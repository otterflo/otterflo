import { useId, useState } from "react";
import { buttonVariants, Button } from "@otterflo/ui/components/button";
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { toast } from "@otterflo/ui/components/sonner";
import {
  Add01Icon,
  ArrowRight01Icon,
  Copy01Icon,
  HugeiconsIcon,
  Key01Icon,
  MoreHorizontalIcon,
  ServerStack01Icon,
  Settings02Icon,
  Tick02Icon,
} from "@otterflo/ui/lib/icons";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { cn } from "@otterflo/ui/lib/utils";
import type { WorkspaceSummary } from "@/lib/api/types";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { useRemoveKey, useSaveKey } from "./api";
import { accountKindsCount, GROUPS, waitingForKey } from "./format";
import { OutMark, StatusWord } from "./plugin-bits";
import { PluginConnectorMark, PrimaryApiMark, ProviderTile } from "./provider-tile";
import type { CatalogEntry, PluginCatalog, PrimaryApiApp, PrimaryApiLink } from "./types";

/*
 * A self-hosted server's PrimaryAPI link (W124a, W124b): the one place Otterflo shows PrimaryAPI's
 * name (default 3). W124a: an owner pastes the key, and the accounts it would open show grayed;
 * IMAP works without one. W124b: the key in, the plan, the balance and what agents used, and the
 * workspace's own OAuth apps.
 */

/** "Self-hosted · otterflo.acme.example", in place of the header's button. */
export function SelfHostedBadge({ host }: { host: string | null }) {
  return (
    <span className="flex h-6 shrink-0 items-center gap-1.5 rounded-xl bg-muted px-2 text-xs font-medium text-muted-foreground">
      <HugeiconsIcon icon={ServerStack01Icon} strokeWidth={2} aria-hidden className="size-3" />
      {host ? `Self-hosted · ${host}` : "Self-hosted"}
    </span>
  );
}

// W124a -------------------------------------------------------------------------------------------

export function PasteKeyCard({ link, catalog, workspaceId }: { link: PrimaryApiLink; catalog: PluginCatalog | undefined; workspaceId: string }) {
  const save = useSaveKey(workspaceId);
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const accounts = (catalog?.entries ?? []).filter((entry) => entry.kind === "account" && entry.via === "primaryapi");
  const submit = () => {
    const trimmed = key.trim();
    if (!trimmed) {
      setError("Paste the key from PrimaryAPI.");
      return;
    }
    save.mutate(trimmed, {
      onSuccess: () => {
        setKey("");
        toast.success("The key is in", { description: "Accounts can connect now." });
      },
      onError: (caught) => setError(caught instanceof Error ? caught.message : "PrimaryAPI didn't take the key."),
    });
  };
  return (
    <section aria-label="Power plugins with PrimaryAPI" className="flex flex-col rounded-xl border border-border bg-background shadow-xs">
      <div className="flex items-center gap-3.5 px-5 pt-5 pb-4">
        <PrimaryApiMark size={44} />
        <div className="flex min-w-0 flex-col gap-0.75">
          <h2 className="text-base leading-[22px] font-semibold text-foreground">Power plugins with PrimaryAPI</h2>
          <p className="text-sm text-muted-foreground">One key, and every account below can connect. Calls use your PrimaryAPI credits.</p>
        </div>
      </div>
      <div className="flex items-center justify-center gap-4 border-y border-border bg-sidebar px-6 py-5.5">
        <Node label="Your Otterflo">
          <span className="flex size-12 items-center justify-center rounded-xl border border-border bg-background">
            <OtterMark size={20} className="text-foreground" />
          </span>
        </Node>
        <span className="flex flex-col items-center gap-1">
          <HugeiconsIcon icon={Key01Icon} strokeWidth={1.6} aria-hidden className="size-5 text-muted-foreground" />
          <FlowArrow />
        </span>
        <Node label="PrimaryAPI">
          <PrimaryApiMark size={48} />
        </Node>
        <span className="flex flex-col items-center gap-1">
          <span className="h-5" />
          <FlowArrow />
        </span>
        <Node label="Your accounts" wide>
          <span className="flex items-center gap-1">
            {accounts.slice(0, 4).map((entry) => (
              <ProviderTile key={entry.provider} provider={entry.provider} name={entry.name} size={30} className="border-2 border-sidebar" />
            ))}
            {accounts.length > 4 ? (
              <span className="flex size-7.5 items-center justify-center rounded-md border border-border bg-background text-[11px] font-semibold text-muted-foreground">
                +{accounts.length - 4}
              </span>
            ) : null}
          </span>
        </Node>
      </div>
      <form
        className="flex flex-col gap-2.5 px-5 pt-4.5 pb-5"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label htmlFor={id} className="text-sm font-medium text-foreground">
          PrimaryAPI key
        </label>
        <div className="flex gap-2">
          <Input
            id={id}
            size="lg"
            autoComplete="off"
            spellCheck={false}
            placeholder="pa_live_…"
            value={key}
            aria-invalid={error ? true : undefined}
            onChange={(event) => {
              setKey(event.target.value);
              setError(null);
            }}
            className="h-9 flex-1 font-mono"
          />
          <Button type="submit" className="h-9 px-3.5" loading={save.isPending}>
            Save key
          </Button>
        </div>
        <FieldError>{error ?? (link.status === "key_refused" ? "PrimaryAPI refused the saved key. Paste a new one." : null)}</FieldError>
        <ol className="flex flex-wrap items-center gap-4">
          <li className="flex items-center gap-1.5">
            <StepNumber n={1} on />
            {link.links?.keys ? (
              <a href={link.links.keys} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
                Get a key at primaryapi.com
                <OutMark className="size-2.75" />
              </a>
            ) : (
              <span className="text-xs font-medium text-foreground">Get a key at primaryapi.com</span>
            )}
          </li>
          <li className="flex items-center gap-1.5">
            <StepNumber n={2} />
            <span className="text-xs text-muted-foreground">Paste it here</span>
          </li>
          <li className="flex items-center gap-1.5">
            <StepNumber n={3} />
            <span className="text-xs text-muted-foreground">Connect accounts below</span>
          </li>
        </ol>
      </form>
      {link.links?.addApp ? (
        <a
          href={link.links.addApp}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-2.5 rounded-b-xl border-t border-border bg-sidebar px-5 py-3 outline-none hover:bg-accent focus-visible:bg-accent"
        >
          <HugeiconsIcon icon={Settings02Icon} strokeWidth={1.6} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 text-xs text-muted-foreground">Advanced: sign-in screens show your name instead of Plugin Connector.</span>
          <span className="text-xs font-medium text-foreground">Use your own OAuth apps instead</span>
          <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 text-foreground" />
        </a>
      ) : null}
    </section>
  );
}

function Node({ label, wide = false, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <span className={cn("flex shrink-0 flex-col items-center gap-2", wide ? "w-45" : "w-37.5")}>
      {children}
      <span className="text-xs font-medium text-foreground">{label}</span>
    </span>
  );
}

function FlowArrow() {
  return (
    <svg aria-hidden width="72" height="12" viewBox="0 0 72 12" fill="none" stroke="var(--color-border-focus)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 6H68M64 2L68 6L64 10" />
    </svg>
  );
}

function StepNumber({ n, on = false }: { n: number; on?: boolean }) {
  return (
    <span aria-hidden className={cn("flex size-4.5 items-center justify-center rounded-full text-[10px] font-bold", on ? "bg-tint text-tint-foreground" : "bg-muted text-muted-foreground")}>
      {n}
    </span>
  );
}

/**
 * W124a's "Ready when the key is in": a row per group with the accounts that wait for the key,
 * grayed. Plugins that work without one (IMAP on this server, GitHub, Postgres) sit beside them
 * with Connect.
 */
export function ReadyWhenKeyIsIn({
  catalog,
  onConnect,
  canConnect,
}: {
  catalog: PluginCatalog | undefined;
  onConnect: (entry: CatalogEntry) => void;
  canConnect: (entry: CatalogEntry) => boolean;
}) {
  const waiting = waitingForKey(catalog);
  if (waiting.length === 0) return null;
  const count = waiting.reduce((sum, group) => sum + group.entries.length, 0);
  const direct = (catalog?.entries ?? []).filter((entry) => entry.reason === null && entry.connected === 0 && canConnect(entry));
  // Every group with an account that waits, or with a plugin that works without the key.
  const rows = GROUPS.flatMap(({ id, title }) => {
    const entries = waiting.find((group) => group.group === id)?.entries ?? [];
    const works = direct.filter((entry) => entry.group === id);
    return entries.length || works.length ? [{ group: id, title, entries, works }] : [];
  });
  return (
    <section aria-label="Ready when the key is in" className="flex flex-col gap-2">
      <div className="flex items-baseline gap-2 pl-0.5">
        <h2 className="text-sm font-semibold text-foreground">Ready when the key is in</h2>
        <span className="text-xs text-muted-foreground">{count === 1 ? "1 kind of account" : `${count} kinds of account`}</span>
      </div>
      <ul className="flex flex-col rounded-lg border border-border">
        {rows.map(({ group, title, entries, works }) => {
          return (
            <li key={group} className="flex min-h-12 shrink-0 flex-wrap items-center gap-3 border-b border-border px-4 py-2 last:border-b-0">
              <span className="w-27.5 shrink-0 text-xs font-medium text-muted-foreground">{title}</span>
              {entries.length ? (
                <span className="flex gap-1.5 opacity-45">
                  {entries.map((entry) => (
                    <span key={entry.provider} title={entry.name}>
                      <ProviderTile provider={entry.provider} name={entry.name} size={24} />
                    </span>
                  ))}
                </span>
              ) : null}
              {works.map((entry) => (
                <span key={entry.provider} className="flex min-w-0 flex-1 items-center gap-3">
                  {entries.length ? <span aria-hidden className="h-5 w-px shrink-0 bg-border" /> : null}
                  <ProviderTile provider={entry.provider} name={entry.name} size={24} />
                  <span className="min-w-0 flex-1 truncate text-xs text-foreground">{entry.name} works without a key</span>
                  <Button variant="outline" size="default" onClick={() => onConnect(entry)}>
                    <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" className="size-3" />
                    Connect
                  </Button>
                </span>
              ))}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// W124b -------------------------------------------------------------------------------------------

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const NUMBER = new Intl.NumberFormat("en-US");

export function KeyCard({ link, owner, workspaceId }: { link: PrimaryApiLink; owner: boolean; workspaceId: string }) {
  const remove = useRemoveKey(workspaceId);
  const [confirming, setConfirming] = useState(false);
  const status =
    link.status === "connected"
      ? { tone: "success" as const, text: "Connected" }
      : link.status === "unreachable"
        ? { tone: "warning" as const, text: "Can’t reach PrimaryAPI" }
        : { tone: "warning" as const, text: "Key refused" };
  return (
    <section aria-label="Powered by PrimaryAPI" className="flex flex-col rounded-xl border border-border bg-background">
      <div className="flex items-center gap-3.5 py-4 pr-4 pl-5">
        <PrimaryApiMark size={40} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-foreground">Powered by PrimaryAPI</h2>
            <StatusWord tone={status.tone}>{status.text}</StatusWord>
          </div>
          {link.key ? (
            <div className="flex min-w-0 items-center gap-1.5 text-xs">
              <span className="text-muted-foreground">Key</span>
              <span className="font-mono text-foreground">pa_live_…{link.key.last4}</span>
              <span className="truncate text-muted-foreground">
                · added by {link.key.addedBy.name} on {DAY.format(new Date(link.key.addedAt))}
              </span>
            </div>
          ) : null}
        </div>
        {link.links?.dashboard ? (
          <a href={link.links.dashboard} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: "outline" }))}>
            Open PrimaryAPI
            <OutMark className="text-muted-foreground" />
          </a>
        ) : null}
        {owner ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="More" />}>
              <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem variant="destructive" onClick={() => setConfirming(true)}>
                Remove key
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      {link.account ? (
        <div className="flex rounded-b-xl border-t border-border bg-sidebar">
          <div className="flex min-w-0 flex-1 basis-0 flex-col gap-1 border-r border-border px-5 py-3.5">
            <span className="text-xs text-muted-foreground">Plan</span>
            <span className="flex items-baseline gap-1.5">
              <span className="text-lg leading-6 font-semibold text-foreground">{link.account.plan?.name ?? "Pay as you go"}</span>
              {link.account.plan ? <span className="text-xs text-muted-foreground">{link.account.plan.interval}</span> : null}
            </span>
          </div>
          <div className="flex min-w-0 flex-[1.4] basis-0 flex-col gap-1 border-r border-border px-5 py-3.5">
            <span className="text-xs text-muted-foreground">Balance</span>
            <span className="flex items-baseline gap-1.5">
              <span className="text-lg leading-6 font-semibold text-foreground tabular-nums">{NUMBER.format(link.account.balance.credits)}</span>
              <span className="text-xs text-muted-foreground">credits</span>
            </span>
          </div>
          <div className="flex min-w-0 flex-[1.4] basis-0 flex-col gap-1 px-5 py-3.5">
            <span className="text-xs text-muted-foreground">Agents used this month</span>
            <span className="flex items-center justify-between gap-2">
              <span className="flex items-baseline gap-1.5">
                <span className="text-lg leading-6 font-semibold text-foreground tabular-nums">{NUMBER.format(link.account.usedThisMonth.credits)}</span>
                <span className="text-xs text-muted-foreground">credits</span>
              </span>
              {link.links?.topUp ? (
                <a href={link.links.topUp} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
                  Top up
                  <OutMark className="size-2.75" />
                </a>
              ) : null}
            </span>
          </div>
        </div>
      ) : null}
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove the PrimaryAPI key?</AlertDialogTitle>
            <AlertDialogDescription>
              Every account connected through it stops working here, and routines that use them pause. They stay in PrimaryAPI, where its owner can remove them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              loading={remove.isPending}
              onClick={() =>
                remove.mutate(undefined, {
                  onSuccess: () => setConfirming(false),
                  onError: (error) => toast.error("Couldn't remove the key", { description: error instanceof Error ? error.message : undefined }),
                })
              }
            >
              Remove key
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/** Groups W124b's apps: the workspace's own and drafts one row each, the managed ones in one. */
export function appRows(apps: readonly PrimaryApiApp[]): Array<{ key: string; provider: string; name: string; line: string; state: "yours" | "draft" | "managed" }> {
  const own = apps.filter((app) => app.app !== "managed");
  const managed = apps.filter((app) => app.app === "managed");
  const rows: Array<{ key: string; provider: string; name: string; line: string; state: "yours" | "draft" | "managed" }> = own.map((app) => ({
    key: app.provider,
    provider: app.provider,
    name: app.providerName,
    line: app.app === "yours" ? `Your app · ${app.name ?? app.providerName}` : "Plugin Connector until your draft passes a test",
    state: app.app as "yours" | "draft",
  }));
  if (managed.length) {
    rows.push({
      key: "managed",
      provider: managed[0]!.provider,
      name: managed.length === 1 ? managed[0]!.providerName : `${managed[0]!.providerName} and ${managed.length - 1} more`,
      line: "Plugin Connector",
      state: "managed",
    });
  }
  return rows;
}

export function OwnAppsCard({ link, workspace }: { link: PrimaryApiLink; workspace: Pick<WorkspaceSummary, "name" | "logo" | "color"> }) {
  const [copied, setCopied] = useState(false);
  const apps = link.apps ?? [];
  const rows = appRows(apps);
  const own = apps.find((app) => app.app !== "managed") ?? null;
  const ownName = apps.find((app) => app.app === "yours")?.name ?? `${workspace.name} Agents`;
  const copy = () => {
    if (!link.redirectBase) return;
    void navigator.clipboard?.writeText(link.redirectBase).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      },
      () => toast.error("Couldn't copy"),
    );
  };
  return (
    <section aria-label="Your own OAuth apps" className="flex flex-col rounded-xl border border-border">
      <div className="flex items-center gap-2.5 border-b border-border py-3.5 pr-4 pl-5">
        <HugeiconsIcon icon={Settings02Icon} strokeWidth={1.6} aria-hidden className="size-4 text-foreground" />
        <h2 className="text-sm font-semibold text-foreground">Your own OAuth apps</h2>
        <span className="flex h-5 items-center rounded-lg bg-muted px-1.75 text-[11px] font-medium text-muted-foreground">Advanced</span>
        <span className="flex-1" />
        {link.links?.addApp ? (
          <a href={link.links.addApp} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: "outline" }))}>
            Add an app in PrimaryAPI
            <OutMark className="text-muted-foreground" />
          </a>
        ) : null}
      </div>
      <div className="flex items-center gap-3 border-b border-border bg-sidebar px-5 py-4">
        <ConsentSample label="Without your app" mark={<PluginConnectorMark size={24} />} name="Plugin Connector" />
        <svg aria-hidden width="40" height="12" viewBox="0 0 40 12" className="mt-4.5 shrink-0" fill="none" stroke="var(--color-border-focus)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 6H36M32 2L36 6L32 10" />
        </svg>
        <ConsentSample
          label="With your app"
          mark={<WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={24} />}
          name={ownName}
          highlighted
        />
      </div>
      {rows.map((row) => (
        <div key={row.key} className="flex h-12 shrink-0 items-center gap-3 border-b border-border px-5">
          <ProviderTile provider={row.provider} name={row.name} size={24} />
          <span className="w-37.5 shrink-0 truncate text-sm font-medium text-foreground">{row.name}</span>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{row.line}</span>
          <span className="flex w-32.5 shrink-0 justify-end">
            <AppState state={row.state} />
          </span>
        </div>
      ))}
      {link.redirectBase ? (
        <div className="flex flex-col gap-2 px-5 pt-3.5 pb-4">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-foreground">Sign-in address on your server</span>
            <span className="text-xs text-muted-foreground">PrimaryAPI sends people back here</span>
          </div>
          <div className="flex h-8.5 shrink-0 items-center gap-2 rounded-sm border border-border bg-sidebar pr-1.5 pl-2.5">
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">{link.redirectBase}</span>
            <Button variant="outline" size="sm" onClick={copy} className="bg-background">
              <HugeiconsIcon icon={copied ? Tick02Icon : Copy01Icon} strokeWidth={2} data-icon="inline-start" className="size-3" />
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          {own ? (
            <span className="flex items-center gap-1.5 text-xs">
              <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.4} aria-hidden className="size-3 text-success" />
              <span className="text-muted-foreground">{own.providerName} sends people to</span>
              <span className="font-mono text-foreground">…/oauth/{own.provider}/callback</span>
            </span>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function ConsentSample({ label, mark, name, highlighted = false }: { label: string; mark: React.ReactNode; name: string; highlighted?: boolean }) {
  return (
    <div className="flex min-w-0 flex-1 basis-0 flex-col gap-1.5">
      <span className="text-[11px] leading-3.5 font-medium text-muted-foreground">{label}</span>
      <span className={cn("flex items-center gap-2.5 rounded-md border bg-background px-3 py-2.5", highlighted ? "border-primary" : "border-border")}>
        {mark}
        <span className="truncate text-xs text-foreground">
          <span className="font-semibold">{name}</span> wants to use your account
        </span>
      </span>
    </div>
  );
}

function AppState({ state }: { state: "yours" | "draft" | "managed" }) {
  const style =
    state === "yours"
      ? { chip: "bg-success/8 text-success", dot: "bg-success", text: "Custom · Active" }
      : state === "draft"
        ? { chip: "bg-agent-tint text-agent-foreground", dot: "bg-agent", text: "Draft · Untested" }
        : { chip: "bg-muted text-muted-foreground", dot: "bg-border-focus", text: "Managed" };
  return (
    <span className={cn("flex h-5.5 items-center gap-1.25 rounded-[11px] px-2 text-xs font-medium", style.chip)}>
      <span aria-hidden className={cn("size-1.5 rounded-full", style.dot)} />
      {style.text}
    </span>
  );
}

/** "All 21 kinds of account can connect now, same list as Otterflo cloud." */
export function AllReadyBanner({ catalog, onConnect }: { catalog: PluginCatalog | undefined; onConnect: () => void }) {
  const count = accountKindsCount(catalog);
  return (
    <div className="flex items-center gap-3 rounded-lg border border-success/20 bg-success/4 px-4 py-3">
      <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.2} aria-hidden className="size-4 shrink-0 text-success" />
      <span className="min-w-0 flex-1 text-sm text-foreground">
        All {count} {count === 1 ? "kind" : "kinds"} of account can connect now, same list as Otterflo cloud.
      </span>
      <button type="button" onClick={onConnect} className="flex items-center gap-1 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
        Connect an account
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
      </button>
    </div>
  );
}
