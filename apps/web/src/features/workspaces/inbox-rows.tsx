import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { lazyView } from "@/features/inbox/lazy-view";
import { defineInboxRows, whoDid, type InboxLine, type InboxLineContext, type InboxRow, type InboxRows, type InboxRowsOptions } from "@/features/inbox/rows";
import { areLoaded, failedToLoad, refreshEvery } from "@/features/inbox/use-inbox";
import { workspaceKeys, workspacesApi, type InboxJoinRequest } from "./api";

/*
 * Requests to join (Ask to join) in owners' and admins' Inbox: "Sam Taylor wants to join"
 * (contracts/product-api.md, "Asking to join"). The page of one is ./inbox-view.tsx.
 */

export interface JoinRequestRow extends InboxRow {
  entry: InboxJoinRequest;
}

const ADMINS = new Set(["owner", "admin"]);

/** The workspace's requests as Inbox rows: pending ones need the person, answered ones are handled. */
export function joinRequestRows(entries: readonly InboxJoinRequest[]): { needsYou: JoinRequestRow[]; handled: JoinRequestRow[] } {
  const needsYou: JoinRequestRow[] = [];
  const handled: JoinRequestRow[] = [];
  for (const entry of entries) {
    if (entry.request.status === "pending") needsYou.push({ key: `join:${entry.request.id}`, at: entry.request.createdAt, entry });
    else if (entry.handledAt) handled.push({ key: `join:${entry.request.id}`, at: entry.handledAt, entry });
  }
  return { needsYou, handled };
}

/** A request as a line in the side panel. */
export function joinRequestLine({ entry }: JoinRequestRow, { handled, viewerId }: InboxLineContext): InboxLine {
  const { person, status, answeredBy } = entry.request;
  const who = whoDid(answeredBy, viewerId);
  const ended = status === "approved" ? `${who ?? "Someone"} let them in` : status === "denied" ? `${who ?? "Someone"} said no` : "Nobody answered in time";
  return {
    face: { person: { name: person.name || person.email, picture: person.image } },
    title: `${person.name || person.email} ${handled ? "wanted" : "wants"} to join`,
    from: person.name ? person.email : "Members",
    note: handled ? ended : null,
  };
}

function useJoinRequestRows(options: InboxRowsOptions): InboxRows<JoinRequestRow> {
  const { workspace } = useActiveWorkspace();
  const manage = ADMINS.has(workspace.role);
  const open = useQuery({
    queryKey: [...workspaceKeys.joinRequests(workspace.id), "open"],
    queryFn: () => workspacesApi.listJoinRequests(workspace.id, { status: "open" }),
    enabled: manage,
    refetchInterval: refreshEvery(options, 15_000, 60_000),
    retry: false,
  });
  const answered = useQuery({
    queryKey: [...workspaceKeys.joinRequests(workspace.id), "handled"],
    queryFn: () => workspacesApi.listJoinRequests(workspace.id, { status: "handled" }),
    enabled: manage && options.handled !== null,
    refetchInterval: refreshEvery(options, 30_000, false),
    retry: false,
  });
  // Someone who isn't an admin anymore doesn't keep what they were shown as one.
  const needsYou = useMemo(() => joinRequestRows((manage && open.data) || []).needsYou, [manage, open.data]);
  const handled = useMemo(() => joinRequestRows((manage && answered.data) || []).handled, [manage, answered.data]);
  return { loaded: areLoaded(open), handledLoaded: areLoaded(answered), needsYou, handled, failed: failedToLoad("Requests to join the workspace", open, answered) };
}

export const joinRequestInboxRows = defineInboxRows<JoinRequestRow>({
  id: "join-requests",
  useRows: useJoinRequestRows,
  line: joinRequestLine,
  crumbs: () => [{ label: "Members", icon: "people", leads: { target: at.settings("members") } }, { label: "Request to join" }],
  // Where they are now, or aren't.
  place: () => ({ label: "Open Members", target: at.settings("members") }),
  View: lazyView(() => import("./inbox-view").then((module) => module.JoinRequestView)),
});
