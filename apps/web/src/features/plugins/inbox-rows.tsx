import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { lazyView } from "@/features/inbox/lazy-view";
import { defineInboxRows, whoDid, type InboxCrumb, type InboxLine, type InboxLineContext, type InboxPlace, type InboxRow, type InboxRows, type InboxRowsOptions } from "@/features/inbox/rows";
import { areLoaded, failedToLoad, refreshEvery } from "@/features/inbox/use-inbox";
import { pluginRequestsQuery } from "./api";
import { discoverAt } from "./discover/routes";
import type { PluginRequest } from "./types";

/*
 * A member asking to connect a plugin they can't connect themselves (contracts/plugins.md, "Asking an
 * admin"), in the Inbox of owners and admins. Connecting a plugin of that provider hands it in by
 * itself. The page of one is ./inbox-view.tsx.
 */

export interface RequestRow extends InboxRow {
  request: PluginRequest;
}

/** "Sam Taylor asks to connect Notion", "… for Marketing" when they named a team folder. */
export function requestTitle(request: Pick<PluginRequest, "requestedBy" | "providerName" | "team">): string {
  return `${request.requestedBy.name || "Someone"} asks to connect ${request.providerName}${request.team ? ` for ${request.team.name}` : ""}`;
}

/** Open requests by when they were made; handled ones by when they were done or connected. */
export function requestRows(requests: readonly PluginRequest[]): { needsYou: RequestRow[]; handled: RequestRow[] } {
  const needsYou: RequestRow[] = [];
  const handled: RequestRow[] = [];
  for (const request of requests) {
    const done = request.doneAt ?? request.connectedAt ?? request.declinedAt ?? null;
    (done ? handled : needsYou).push({ key: `plugin-request:${request.id}`, at: done ?? request.createdAt, request });
  }
  return { needsYou, handled };
}

/** A request as a line in the side panel; its team folder stands under the title. */
export function requestLine({ request }: RequestRow, { handled, viewerId }: InboxLineContext): InboxLine {
  const declined = request.declinedAt && !request.doneAt ? `${whoDid(request.declinedBy, viewerId) ?? "Someone"} said no` : null;
  return {
    face: { person: request.requestedBy },
    title: requestTitle({ ...request, team: null }),
    from: request.team?.name ?? "Plugins",
    note: !handled ? null : (declined ?? (request.connectedAt && !request.doneAt ? "Connected" : "Done")),
    teamId: request.team?.teamId ?? null,
  };
}

/** The app's page, answering the request: its banner, and the connect window with its folder on. */
export const requestPlace = ({ request }: RequestRow): InboxPlace => ({
  label: `Open ${request.providerName}`,
  target: discoverAt.app(request.provider),
  search: { request: request.id, connect: 1 },
});

const requestCrumbs = ({ request }: RequestRow): InboxCrumb[] => [
  { label: "Plugins", icon: "plugins", leads: { target: discoverAt.discover() } },
  { label: request.providerName, icon: { provider: request.provider, name: request.providerName } },
];

function useRequestRows(options: InboxRowsOptions): InboxRows<RequestRow> {
  const { workspace } = useActiveWorkspace();
  const admin = workspace.role !== "member";
  const open = useQuery({ ...pluginRequestsQuery(workspace.id, "open"), enabled: admin, refetchInterval: refreshEvery(options, 15_000, 60_000), retry: false });
  const done = useQuery({ ...pluginRequestsQuery(workspace.id, "handled"), enabled: admin && options.handled !== null, refetchInterval: refreshEvery(options, 30_000, false), retry: false });
  // Someone who isn't an admin anymore doesn't keep what they were shown as one.
  const needsYou = useMemo(() => requestRows((admin && open.data) || []).needsYou, [admin, open.data]);
  const handled = useMemo(() => requestRows((admin && done.data) || []).handled, [admin, done.data]);
  return { loaded: areLoaded(open), handledLoaded: areLoaded(done), needsYou, handled, failed: failedToLoad("Requests to connect apps", open, done) };
}

/** Plugins' row kind in the Inbox (features/inbox/row-registry.ts). */
export const pluginRequestInboxRows = defineInboxRows<RequestRow>({
  id: "plugin-requests",
  useRows: useRequestRows,
  line: requestLine,
  crumbs: requestCrumbs,
  place: requestPlace,
  View: lazyView(() => import("./inbox-view").then((module) => module.PluginRequestView)),
});
