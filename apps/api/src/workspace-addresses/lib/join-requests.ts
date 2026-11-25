/**
 * Asking to join a workspace (contracts/product-api.md, "Asking to join"): the rules that need no
 * database, so they can be tested on their own.
 */

export const JOIN_REQUEST_STATUSES = ['pending', 'approved', 'denied', 'expired'] as const;
export type JoinRequestStatus = (typeof JOIN_REQUEST_STATUSES)[number];

const DAY_MS = 24 * 60 * 60 * 1000;

/** A request nobody answers expires after 30 days. */
export const JOIN_REQUEST_TTL_MS = 30 * DAY_MS;

/** After a denial, the person may ask the same workspace again 7 days later. */
export const ASK_AGAIN_AFTER_DENIAL_MS = 7 * DAY_MS;

/** New requests a person may make a day, across workspaces. */
export const JOIN_REQUESTS_PER_DAY = 10;
export const JOIN_REQUEST_WINDOW_MS = DAY_MS;

/** Checks and resolves of addresses a person may make together, per window. */
export const ADDRESS_LOOKUPS_PER_MINUTE = 60;
export const ADDRESS_LOOKUP_WINDOW_MS = 60_000;

/** A request's status as of `now`: a pending one past its `expiresAt` has expired. */
export function joinRequestStatusAt(request: { status: JoinRequestStatus; expiresAt: Date }, now: Date = new Date()): JoinRequestStatus {
  return request.status === 'pending' && request.expiresAt.getTime() <= now.getTime() ? 'expired' : request.status;
}

/** When someone denied at `deniedAt` may ask again, or null when they may now. */
export function askAgainAt(deniedAt: Date | null, now: Date = new Date()): Date | null {
  if (!deniedAt) return null;
  const at = new Date(deniedAt.getTime() + ASK_AGAIN_AFTER_DENIAL_MS);
  return at.getTime() > now.getTime() ? at : null;
}

/**
 * Whether the person is over the day's requests: `count` new requests in the last day, the oldest
 * at `oldest`. The seconds until another is let through, at least 1, or null when it is.
 */
export function overDailyRequests(count: number, oldest: Date | null, now: Date = new Date()): number | null {
  if (count < JOIN_REQUESTS_PER_DAY || !oldest) return null;
  return Math.max(1, Math.ceil((oldest.getTime() + JOIN_REQUEST_WINDOW_MS - now.getTime()) / 1000));
}

/** "26 November 2026", for messages. */
export function dayOf(date: Date): string {
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export const JOIN_INBOX_FILTERS = ['open', 'handled', 'all'] as const;
export type JoinInboxFilter = (typeof JOIN_INBOX_FILTERS)[number];

/** A request as the Inbox filters it. */
export interface JoinInboxCandidate {
  status: JoinRequestStatus;
  createdAt: Date;
  answeredAt: Date | null;
  answeredBy: string | null;
}

/**
 * Whether a request is in an owner's or admin's Inbox, and when it left Needs you: open while
 * pending; handled once the caller answered it. One another owner or admin answered, or that
 * expired, isn't theirs any more. `since`: only items made (handled ones: answered) at or after it.
 */
export function joinInboxItem(
  request: JoinInboxCandidate,
  callerId: string,
  filter: JoinInboxFilter,
  since: Date | null,
): { handledAt: Date | null; at: Date } | null {
  let item: { handledAt: Date | null; at: Date } | null = null;
  if (request.status === 'pending') item = { handledAt: null, at: request.createdAt };
  else if ((request.status === 'approved' || request.status === 'denied') && request.answeredBy === callerId && request.answeredAt) {
    item = { handledAt: request.answeredAt, at: request.answeredAt };
  }
  if (!item) return null;
  if (filter === 'open' && item.handledAt) return null;
  if (filter === 'handled' && !item.handledAt) return null;
  if (since && item.at.getTime() < since.getTime()) return null;
  return item;
}
