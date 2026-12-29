/*
 * The Inbox's address: the open item (`?item=`), what the list is narrowed to (`?show=approvals`,
 * `?from=` an agent's id, `?team=`), and whether it has everything that was ever handled (`?done=all`). The
 * side panel sets it and the page (./inbox-page.tsx, loaded when first opened) reads it, so Back, a
 * reload and a copied link open the same thing.
 */

export interface InboxSearch {
  /** Only what agents ask. */
  show?: "approvals";
  /** Everything that was handled, and not only the latest. */
  done?: "all";
  /** Who items come from: an agent's id, or `routines`. */
  from?: string;
  /** One team folder's items (its id), or `none`: the person's own (./teams.ts). */
  team?: string;
  /** The open item's key (./rows.ts), such as `approval:<id>`. */
  item?: string;
  /** A lead's group to open (a notification about the agents it started, features/swarms/notify.ts): its run, or `connection:<id>`. */
  lead?: string;
}

const KEY = /^[A-Za-z0-9_:.-]{1,160}$/;

export function validateInboxSearch(search: Record<string, unknown>): InboxSearch {
  return {
    // `review` and `done` were once views of their own. A link that still says one opens the whole list.
    show: search.show === "approvals" ? "approvals" : undefined,
    done: search.done === "all" || search.show === "done" ? "all" : undefined,
    from: typeof search.from === "string" && search.from ? search.from : undefined,
    team: typeof search.team === "string" && /^[A-Za-z0-9-]{1,64}$/.test(search.team) ? search.team : undefined,
    item: typeof search.item === "string" && KEY.test(search.item) ? search.item : undefined,
    lead: typeof search.lead === "string" && /^[A-Za-z0-9_:.-]{1,120}$/.test(search.lead) ? search.lead : undefined,
  };
}
