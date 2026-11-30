import type { InboxItem } from "./use-inbox";

/*
 * The Inbox's address: which filter shows (`?show=`) and whose items (`?from=` an agent id). The
 * side panel sets them and the page (./inbox-page.tsx, loaded when first opened) reads them.
 */

export type InboxFilter = "all" | "approvals" | "review" | "done";

export interface InboxSearch {
  show?: Exclude<InboxFilter, "all">;
  from?: string;
}

export function validateInboxSearch(search: Record<string, unknown>): InboxSearch {
  const show = search.show;
  return {
    show: show === "approvals" || show === "review" || show === "done" ? show : undefined,
    from: typeof search.from === "string" && search.from ? search.from : undefined,
  };
}

export function matchesFilter(item: InboxItem, filter: InboxFilter, from: string | undefined): boolean {
  if (from && item.agentId !== from) return false;
  if (filter === "approvals") return item.kind === "approval";
  if (filter === "review") return item.kind === "review";
  return true;
}
