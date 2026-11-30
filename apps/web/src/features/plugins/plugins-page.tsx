import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import {
  Add01Icon,
  ArrowRight01Icon,
  CloudIcon,
  FolderLockedIcon,
  HugeiconsIcon,
  MoreHorizontalIcon,
  SecurityCheckIcon,
  UserIcon,
  ViewIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { WorkspaceSummary } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, type Target } from "@/lib/links";
import { useInstallResult } from "@/features/github/plugins-github";
import { LoadError, SettingsPage } from "@/features/settings/settings-page";
import { CloudBanners } from "@/features/cloud/banners";
import { catalogQuery, pluginsQuery, useDisconnectAccount } from "./api";
import { ConnectDialog, type ConnectStart } from "./connect-dialog";
import {
  addableEntries,
  canOpen,
  connectAction,
  groupCount,
  isLockedEntry,
  serverNotLinked,
  pluginSections,
  rowSubtitle,
  rowTitle,
  ruleSummary,
  statusNote,
  type PluginSection,
  type Role,
} from "./format";
import { ImapDialog } from "./imap-dialog";
import { ConnectChip, OwnerChip } from "./plugin-bits";
import { ProviderTile } from "./provider-tile";
import type { CatalogEntry, Plugin } from "./types";

/*
 * Settings › Plugins (W120; was Connections until 2026-11-28): every plugin the person can see,
 * by group, each with its owner and its rules in a line, then the group's Connect chips. A row
 * opens its plugin: an account's page (W122), GitHub's section (W113), a database's page (W38).
 * App accounts connect through the server's Otterflo Cloud link; while it has none (W132), their
 * chips are gray with a lock under one line to link it (server admins) or that says who can.
 */
export function PluginsPage() {
  const { workspace, me } = useActiveWorkspace();
  const navigate = useNavigate();
  const role = workspace.role as Role;
  const plugins = useQuery(pluginsQuery(workspace.id));
  const catalog = useQuery(catalogQuery(workspace.id));
  const [connecting, setConnecting] = useState<ConnectStart | null>(null);
  const [imap, setImap] = useState(false);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  // GitHub's install page sends people back here with `?github=connected` (contracts/github.md).
  useInstallResult();

  const markNew = (accountId: string) => setFresh((previous) => new Set([...previous, accountId]));

  const connect = (entry: CatalogEntry) => {
    // A locked chip (W132): a server admin goes to link the server.
    if (isLockedEntry(entry)) {
      if (catalog.data?.cloud.canLink) void navigate(at.settings("otterflo-cloud"));
      return;
    }
    switch (connectAction(entry, role)) {
      case "oauth":
      case "merchant_app":
      case "api_key":
        setConnecting({ kind: "connect", entry });
        break;
      case "imap":
        setImap(true);
        break;
      case "postgres":
        void navigate(at.settings("plugins/postgres"));
        break;
      case "github":
        void navigate(at.settings("plugins/github"));
        break;
      default:
        break;
    }
  };

  const sections = pluginSections(plugins.data ?? [], catalog.data, role);
  const notLinked = serverNotLinked(catalog.data);
  const canLink = !!catalog.data?.cloud.canLink;

  return (
    <SettingsPage
      title="Plugins"
      description={`Accounts ${workspace.name}’s agents can use, each with its own access.`}
      action={<AddPluginMenu catalog={catalog.data} role={role} onConnect={connect} />}
    >
      <div className="flex flex-col gap-6">
        <CloudBanners place="plugins" />
        {notLinked ? <LinkLine canLink={canLink} /> : null}
        <RulesStrip />
        {plugins.isPending ? (
          <GroupsSkeleton />
        ) : plugins.isError ? (
          <LoadError error={plugins.error} onRetry={() => void plugins.refetch()} />
        ) : (
          <div id="plugin-groups" className="flex scroll-mt-6 flex-col gap-6">
            {sections.map((section) => (
              <Group
                key={section.group}
                section={section}
                viewerId={me.user.id}
                workspace={workspace}
                fresh={fresh}
                canLink={canLink}
                onConnect={connect}
              />
            ))}
          </div>
        )}
      </div>
      <ConnectDialog start={connecting} onClose={() => setConnecting(null)} onConnected={(accountId, refreshed) => !refreshed && markNew(accountId)} />
      <ImapDialog
        open={imap}
        onClose={() => setImap(false)}
        onConnected={markNew}
        connectInstead={(provider) => {
          // W123's lookup: a Gmail or Microsoft mailbox connects with its own sign-in, where this server offers it.
          const entry = catalog.data?.entries.find((candidate) => candidate.provider === provider && candidate.available);
          return entry && connectAction(entry, role) === "oauth" ? () => setConnecting({ kind: "connect", entry }) : null;
        }}
      />
    </SettingsPage>
  );
}

/**
 * W132's line while the server isn't linked: Link this server, for a server admin (to Settings ›
 * Otterflo Cloud); for everyone else, who can.
 */
function LinkLine({ canLink }: { canLink: boolean }) {
  if (!canLink) {
    return (
      <div className="flex items-center gap-3 rounded-lg border border-dashed border-border-focus py-2.5 pr-2.5 pl-3.5">
        <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-[7px] bg-muted text-muted-foreground">
          <HugeiconsIcon icon={CloudIcon} strokeWidth={1.8} className="size-4" />
        </span>
        <p className="min-w-0 flex-1 text-sm text-foreground">A server admin can link this server to Otterflo Cloud to connect Gmail, Slack and more.</p>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-3 rounded-lg border border-primary/15 bg-tint py-2.5 pr-2.5 pl-3.5">
      <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-[7px] bg-primary text-primary-foreground">
        <HugeiconsIcon icon={CloudIcon} strokeWidth={1.8} className="size-4" />
      </span>
      <p className="min-w-0 flex-1 text-sm font-medium text-foreground">Link this server to Otterflo Cloud to connect Gmail, Slack and more</p>
      <Link {...at.settings("otterflo-cloud")} className={cn(buttonVariants(), "h-7.5 shrink-0 gap-1 pr-2 pl-3")}>
        Link this server
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} data-icon="inline-end" className="size-3.5" />
      </Link>
    </div>
  );
}

/** W120's strip: the four rules every plugin starts with, and "Agent rules ›". */
function RulesStrip() {
  const items: Array<{ icon: IconSvgElement; text: string }> = [
    { icon: ViewIcon, text: "Reads run on their own" },
    { icon: SecurityCheckIcon, text: "Changes ask a person first" },
    { icon: UserIcon, text: "Yours only run for you" },
    { icon: FolderLockedIcon, text: "Shared ones pick their folders" },
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 rounded-lg border border-border bg-sidebar px-4 py-2.5">
      {items.map((item) => (
        <span key={item.text} className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={item.icon} strokeWidth={1.75} aria-hidden className="size-3.75 shrink-0" />
          {item.text}
        </span>
      ))}
      <span className="flex-1" />
      <Link {...at.settings("agent-rules")} className="flex items-center gap-1 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
        Agent rules
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
      </Link>
    </div>
  );
}

/** "Add plugin": everything this person can connect, by group. */
function AddPluginMenu({ catalog, role, onConnect }: { catalog: Parameters<typeof addableEntries>[0]; role: Role; onConnect: (entry: CatalogEntry) => void }) {
  const groups = addableEntries(catalog, role);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" disabled={groups.length === 0} className="h-8 shrink-0 pr-3 pl-2.5" />}>
        <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" className="size-3.5" />
        Add plugin
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-96 w-60">
        {groups.map((group, index) => (
          <DropdownMenuGroup key={group.title}>
            {index > 0 ? <DropdownMenuSeparator /> : null}
            <DropdownMenuLabel>{group.title}</DropdownMenuLabel>
            {group.entries.map((entry) => (
              <DropdownMenuItem key={entry.provider} onClick={() => onConnect(entry)}>
                <ProviderTile provider={entry.provider} name={entry.name} size={16} />
                {entry.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Group({
  section,
  viewerId,
  workspace,
  fresh,
  canLink,
  onConnect,
}: {
  section: PluginSection;
  viewerId: string;
  workspace: WorkspaceSummary;
  fresh: ReadonlySet<string>;
  /** A locked chip takes a server admin to link the server; for anyone else it does nothing. */
  canLink: boolean;
  onConnect: (entry: CatalogEntry) => void;
}) {
  return (
    <section aria-label={section.title} className="flex flex-col gap-2 pt-1">
      <div className="flex items-baseline gap-2 pl-0.5">
        <h2 className="text-sm font-semibold text-foreground">{section.title}</h2>
        <span className="text-xs text-muted-foreground">{groupCount(section.rows.length)}</span>
      </div>
      <div className="flex flex-col overflow-hidden rounded-lg border border-border">
        {section.rows.length ? (
          <ul className="flex flex-col">
            {section.rows.map((plugin) => (
              <PluginRow key={plugin.id} plugin={plugin} viewerId={viewerId} workspace={workspace} fresh={fresh.has(plugin.id)} />
            ))}
          </ul>
        ) : null}
        {section.chips.length || section.note ? (
          <div className="flex flex-wrap items-center gap-2 bg-sidebar px-4 py-2.5 not-first:border-t not-first:border-border">
            {section.chips.length ? <span className="w-13 shrink-0 text-xs text-muted-foreground">Connect</span> : null}
            {section.chips.map((entry) => (
              <ConnectChip key={entry.provider} entry={entry} locked={isLockedEntry(entry)} disabled={isLockedEntry(entry) && !canLink} onClick={() => onConnect(entry)} />
            ))}
            {section.note ? (
              <>
                <span className="flex-1" />
                <span className="text-xs text-muted-foreground">{section.note}</span>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** Where a row goes: an account's page, GitHub's section, a database's page. */
function rowTarget(plugin: Plugin): Target {
  if (plugin.kind === "github") return at.settings("plugins/github");
  if (plugin.kind === "database") return at.database({ id: plugin.id, name: plugin.name });
  return at.pluginAccount({ id: plugin.id, handle: plugin.name });
}

/** One 52 row: the tile, the title and its gray line, whose it is, its rules, a chevron. */
function PluginRow({ plugin, viewerId, workspace, fresh }: { plugin: Plugin; viewerId: string; workspace: WorkspaceSummary; fresh: boolean }) {
  const note = statusNote(plugin);
  const openable = canOpen(plugin, viewerId);
  const body = (
    <>
      <ProviderTile provider={plugin.provider} name={plugin.providerName} size={28} />
      <span className="flex min-w-0 flex-1 basis-0 flex-col">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-sm font-medium text-foreground">{rowTitle(plugin)}</span>
          {fresh ? <span className="flex h-4.5 shrink-0 items-center rounded-[9px] bg-primary px-1.5 text-[10px] leading-3 font-semibold text-primary-foreground">New</span> : null}
        </span>
        <span className="truncate text-xs text-muted-foreground">{rowSubtitle(plugin)}</span>
      </span>
      <span className="flex w-24 shrink-0">
        <OwnerChip owner={plugin.owner} viewerId={viewerId} workspace={workspace} />
      </span>
      <span className={cn("w-42 shrink-0 truncate text-right text-xs", note?.tone === "warning" ? "text-warning" : "text-muted-foreground")}>
        {note ? note.text : ruleSummary(plugin.rules)}
      </span>
    </>
  );
  if (!openable) {
    return (
      <li className={cn("flex h-13 shrink-0 items-center gap-3 border-b border-border px-4 last:border-b-0", fresh && "bg-tint/60")}>
        {body}
        <OthersAccountMenu plugin={plugin} workspaceId={workspace.id} />
      </li>
    );
  }
  return (
    <li className="border-b border-border last:border-b-0">
      <Link
        {...rowTarget(plugin)}
        search={{}}
        className={cn(
          "flex h-13 shrink-0 items-center gap-3 px-4 outline-none hover:bg-accent focus-visible:bg-accent",
          fresh && "bg-tint/60",
        )}
      >
        {body}
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
}

/**
 * Someone's own account, as an owner or admin sees it: its row and Disconnect, nothing more
 * (contracts/plugins.md, "Who sees which plugin").
 */
function OthersAccountMenu({ plugin, workspaceId }: { plugin: Plugin; workspaceId: string }) {
  const disconnect = useDisconnectAccount(workspaceId);
  const [confirming, setConfirming] = useState(false);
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

function GroupsSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-6">
      {[2, 1].map((rows, index) => (
        <div key={index} className="flex flex-col gap-2 pt-1">
          <Skeleton className="h-3 w-24" />
          <div className="flex flex-col rounded-lg border border-border">
            {Array.from({ length: rows }, (_, row) => (
              <div key={row} className="flex h-13 items-center gap-3 border-b border-border px-4 last:border-b-0">
                <Skeleton className="size-7 rounded-[7px]" />
                <div className="flex flex-col gap-1.5">
                  <Skeleton className="h-2.5 w-36" />
                  <Skeleton className="h-2 w-52" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
