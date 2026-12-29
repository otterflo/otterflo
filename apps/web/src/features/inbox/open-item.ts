import type { InboxRow } from "./rows";
import type { InboxSearch } from "./search";

/*
 * Which item is open, and when it may be answered. A yes can send an email, and nobody gets one
 * back, so these rules hold for every kind of item:
 * - The address says which one is open (`?item=`), and only the person changes it: with a click, a
 *   key, or an answer, after which the next one opens. One that leaves the list by itself stays on
 *   the page and says how it ended.
 * - From the moment another one is asked for until the page shows it, nothing is answered.
 * - One that came by itself, or whose yes goes out, is answered only once there was time to read it.
 * Plain functions and data, so the rules are tested without a browser.
 */

/** The item the address names. A notification's `?lead=` names a lead's group. Null: none, so the first that waits. */
export const itemInAddress = (search: Pick<InboxSearch, "item" | "lead">): string | null => search.item ?? (search.lead ? `agents:${search.lead}` : null);

/** The item to open: the one the address names, wherever it went, else the first of what is listed. */
export const itemToOpen = (search: Pick<InboxSearch, "item" | "lead">, listed: readonly InboxRow[]): string | null => itemInAddress(search) ?? listed[0]?.key ?? null;

/** How long a move may take. After that something held it back, and the item on the page can be answered again. */
export const MOVE_MS = 5_000;

/** Since when the open item is there, for `answersUnread` and `clickedUnread` (./rows.ts), which know what is an answer. */
export class OpenItemClock {
  #asked: { key: string | null; at: number; picked: boolean } | null = null;
  #shown: { key: string | null; since: number | null } = { key: null, since: 0 };

  /** Another item is asked for. The person `picked` it with a click or a key, or it is the next one after an answer. */
  ask(key: string | null, now: number, picked: boolean): void {
    this.#asked = key === this.#shown.key ? null : { key, at: now, picked };
  }

  /** The page shows this item now. One the person picked can be answered at once, unless a yes to it goes out. Says whether they picked it. */
  show(key: string | null, now: number, goesOut = false): boolean {
    const picked = this.#asked?.key === key && this.#asked.picked;
    this.#asked = null;
    this.#shown = { key, since: picked && !goesOut ? null : now };
    return picked;
  }

  /** What there is to read of it came only now: the time to read it starts again. */
  read(now: number): void {
    if (this.#shown.since !== null) this.#shown.since = now;
  }

  /** Null: it can be answered at once. Infinity: another one is on its way. */
  since(now: number): number | null {
    if (this.#asked && now - this.#asked.at < MOVE_MS) return Number.POSITIVE_INFINITY;
    return this.#shown.since;
  }
}

/** The app's one clock: the rows in the side panel ask for an item, and the page shows it. */
export const openItemClock = new OpenItemClock();

/** The open item's own chat, while it is beside the page. It came with the item, so it goes with it. */
export const cameAlong: { chat: string | null } = { chat: null };

/** On the page's own element. */
export const ITEM_PAGE = "data-inbox-page";

/** The cursor goes to the page, where the item's own keys answer it. */
export const focusItemPage = (): void => document.querySelector<HTMLElement>(`[${ITEM_PAGE}]`)?.focus({ preventScroll: true });
