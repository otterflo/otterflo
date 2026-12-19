import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { cloneElement, useState, type ReactElement, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { Add01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { catalogQuery, useRefreshAfterConnect, useRequestPlugin } from "./api";
import { ConnectDialog, type ConnectStart } from "./connect-dialog";
import type { ConnectRequest } from "./discover/connect-dialog";
import { addableEntries, connectAction, isLockedEntry, type Role } from "./format";
import { ImapDialog } from "./imap-dialog";
import { ProviderTile } from "./provider-tile";
import type { CatalogEntry, OwnerChoice, UsedByEntry } from "./types";

/** Whose account and who can use it, picked ahead of the Connect dialog (a team's Plugins, its nudge, `?owner=me`). */
export interface ConnectPreset {
  owner?: OwnerChoice;
  usedBy?: UsedByEntry[];
  /** The only choice offered ("me" for a teamspace's each-person plugin). */
  only?: OwnerChoice;
  /** The request it answers (Discover's Approve): P14 starts with its folder on. */
  request?: ConnectRequest;
}

/**
 * Connecting from the Plugins activity, as Settings › Plugins' chips did (contracts/plugins.md,
 * "Connecting an account"): a sign-in or a pasted key in the connect dialog (W121a), the IMAP
 * form (W123), Connect Postgres (W37), GitHub's page (W113a); a locked entry takes a server admin
 * to link the server (W132). `dialogs` goes in the page.
 */
export function useConnecting(): { start: (entry: CatalogEntry, preset?: ConnectPreset) => void; dialogs: ReactNode } {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const role = workspace.role as Role;
  const catalog = useQuery(catalogQuery(workspace.id));
  const refresh = useRefreshAfterConnect(workspace.id);
  const [connecting, setConnecting] = useState<ConnectStart | null>(null);
  const [imap, setImap] = useState<ConnectPreset | null>(null);

  const start = (entry: CatalogEntry, preset: ConnectPreset = {}) => {
    if (isLockedEntry(entry)) {
      if (catalog.data?.cloud.canLink) void navigate(at.settings("otterflo-cloud"));
      return;
    }
    switch (connectAction(entry, role)) {
      case "oauth":
      case "api_key":
        setConnecting({ kind: "connect", entry, ...preset });
        break;
      case "imap":
        setImap(preset);
        break;
      case "postgres":
        void navigate(at.connectPostgres());
        break;
      case "github":
        void navigate(at.githubPlugin());
        break;
      default:
        break;
    }
  };

  const dialogs = (
    <>
      <ConnectDialog start={connecting} onClose={() => setConnecting(null)} onConnected={(accountId) => refresh(accountId)} />
      <ImapDialog
        open={imap !== null}
        owner={imap?.owner}
        only={imap?.only}
        onClose={() => setImap(null)}
        onConnected={(accountId) => refresh(accountId)}
        connectInstead={(provider) => {
          // W123's lookup: a mailbox whose provider has its own sign-in connects with it, where the catalog offers it.
          const entry = catalog.data?.entries.find((candidate) => candidate.provider === provider && candidate.available);
          return entry && connectAction(entry, role) === "oauth" ? () => setConnecting({ kind: "connect", entry }) : null;
        }}
      />
    </>
  );
  return { start, dialogs };
}

/** Ask an admin (Q5): sends the owners and admins an Inbox item, once per provider while the page is open. */
export function useAskAdmin(): { ask: (entry: Pick<CatalogEntry, "provider" | "name">) => void; asked: ReadonlySet<string>; pending: string | null } {
  const { workspace } = useActiveWorkspace();
  const request = useRequestPlugin(workspace.id);
  const [asked, setAsked] = useState<ReadonlySet<string>>(new Set());
  const ask = (entry: Pick<CatalogEntry, "provider" | "name">) =>
    request.mutate(entry.provider, {
      onSuccess: () => {
        setAsked((previous) => new Set([...previous, entry.provider]));
        toast.success("Asked the owners and admins", { description: `They get an Inbox item to connect ${entry.name}.` });
      },
      onError: (error) => toast.error("Couldn't ask", { description: error instanceof Error ? error.message : undefined }),
    });
  return { ask, asked, pending: request.isPending ? (request.variables ?? null) : null };
}

/** "Add plugin": everything this person can connect, by group (the side panel's +). */
export function AddPluginMenu({
  onConnect,
  trigger,
  onNothingToAdd,
}: {
  onConnect: (entry: CatalogEntry) => void;
  /** What opens the menu, in place of the + button: the side panel's + Add a plugin row. */
  trigger?: ReactElement;
  /** With nothing the person may add, the trigger does this instead (the catalog), else it's off. */
  onNothingToAdd?: () => void;
}) {
  const { workspace } = useActiveWorkspace();
  const catalog = useQuery(catalogQuery(workspace.id));
  const groups = addableEntries(catalog.data, workspace.role as Role);
  if (trigger && groups.length === 0) return cloneElement(trigger as ReactElement<{ onOpen?: () => void; "aria-disabled"?: boolean }>, onNothingToAdd ? { onOpen: onNothingToAdd } : { "aria-disabled": true });
  return (
    <DropdownMenu>
      {trigger ? (
        <DropdownMenuTrigger render={trigger} />
      ) : (
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Add plugin" title="Add plugin" disabled={groups.length === 0} />}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} className="size-4" />
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent align={trigger ? "start" : "end"} className="max-h-96 w-60">
        {groups.map((group, index) => (
          <DropdownMenuGroup key={group.title}>
            {index > 0 ? <DropdownMenuSeparator /> : null}
            <DropdownMenuLabel>{group.title}</DropdownMenuLabel>
            {group.entries.map((entry) => (
              <DropdownMenuItem key={entry.provider} onClick={() => onConnect(entry)}>
                <ProviderTile provider={entry.provider} name={entry.name} group={entry.group} size={16} />
                {entry.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
