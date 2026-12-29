import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { catalogQuery, nudgesQuery, useRefreshAfterConnect } from "./api";
import { ConnectDialog, type ConnectStart } from "./connect-dialog";
import type { ConnectRequest } from "./discover/connect-dialog";
import { connectAction, isLockedEntry, type Role } from "./format";
import { ImapDialog } from "./imap-dialog";
import type { CatalogEntry, OwnerChoice, UsedByEntry } from "./types";

/** Whose account and who can use it, picked ahead of the Connect dialog (a team's Plugins, its nudge, `?owner=me`). */
export interface ConnectPreset {
  owner?: OwnerChoice;
  usedBy?: UsedByEntry[];
  /** The only choice offered ("me" for a teamspace's each-person plugin). */
  only?: OwnerChoice;
  /** The request it answers: the dialog starts with its folder on. */
  request?: ConnectRequest;
}

/**
 * Connecting an app from wherever it stands (contracts/plugins.md, "Connecting an account"): a sign-in or
 * a pasted key in the connect dialog, a mailbox's form, Postgres and GitHub on their own pages. An app that
 * waits for the server's link takes a server admin to it. `dialogs` goes in the page.
 */
export function useConnecting(): { start: (entry: CatalogEntry, preset?: ConnectPreset) => void; dialogs: ReactNode } {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const role = workspace.role as Role;
  const catalog = useQuery(catalogQuery(workspace.id));
  const nudges = useQuery(nudgesQuery(workspace.id)).data;
  const refresh = useRefreshAfterConnect(workspace.id);
  const [connecting, setConnecting] = useState<ConnectStart | null>(null);
  const [imap, setImap] = useState<ConnectPreset | null>(null);

  const start = (entry: CatalogEntry, asked: ConnectPreset = {}) => {
    // One of this person's team folders uses the app each person's way: theirs is the one that is missing.
    const own = !asked.owner && !asked.request && !asked.usedBy && nudges?.some((nudge) => nudge.provider === entry.provider);
    const preset: ConnectPreset = own ? { ...asked, owner: "me" } : asked;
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
          // A mailbox whose provider has its own sign-in connects with it, where the catalog offers it.
          const entry = catalog.data?.entries.find((candidate) => candidate.provider === provider && candidate.available);
          return entry && connectAction(entry, role) === "oauth" ? () => setConnecting({ kind: "connect", entry }) : null;
        }}
      />
    </>
  );
  return { start, dialogs };
}
