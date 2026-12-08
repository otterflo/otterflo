import type { InboxItem } from "./use-inbox";

/*
 * The Inbox's address: which filter shows (`?show=`) and whose items (`?from=` an agent id). The
 * side panel sets them and the page (./inbox-page.tsx, loaded when first opened) reads them.
 */

export type InboxFilter = "all" | "approvals" | "review" | "done";

export interface InboxSearch {
  show?: Exclude<InboxFilter, "all">;
  from?: string;
  /** One teamspace's items (its id), or `none`: the person's own (./teams.ts). */
  team?: string;
  /** A lead's group to open (a notification about the agents it started, features/swarms/notify.ts): its run, or `connection:<id>`. */
  lead?: string;
}

export function validateInboxSearch(search: Record<string, unknown>): InboxSearch {
  const show = search.show;
  return {
    show: show === "approvals" || show === "review" || show === "done" ? show : undefined,
    from: typeof search.from === "string" && search.from ? search.from : undefined,
    team: typeof search.team === "string" && /^[A-Za-z0-9-]{1,64}$/.test(search.team) ? search.team : undefined,
    lead: typeof search.lead === "string" && /^[A-Za-z0-9_:.-]{1,120}$/.test(search.lead) ? search.lead : undefined,
  };
}

export function matchesFilter(item: InboxItem, filter: InboxFilter, from: string | undefined): boolean {
  if (from && item.agentId !== from) return false;
  if (filter === "approvals") return item.kind === "approval";
  if (filter === "review") return item.kind === "review";
  return true;
}
