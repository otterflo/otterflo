import type { ChatMemberAccess } from '../../chats/entities/chat-member.entity.js';
import type { WorkspaceRole } from '../../tokens/lib/access-token.js';

/**
 * Requests for access to a chat (contracts/chat-sharing.md, "Requesting access"): the rules that
 * need no database, so they can be tested on their own.
 */

export const ACCESS_REQUEST_STATUSES = ['open', 'approved', 'denied', 'withdrawn', 'expired'] as const;
export type AccessRequestStatus = (typeof ACCESS_REQUEST_STATUSES)[number];

/** How long a request stays open: 7 days, as invitations. */
export const ACCESS_REQUEST_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** The longest note on a request or a denial, after trimming. */
export const NOTE_MAX_LENGTH = 280;

/**
 * A request may only be made this often: per person across every chat, and per person on one
 * chat. Withdrawn and answered requests count, so asking and withdrawing can't flood an Inbox.
 */
export const RATE_LIMITS = {
  person: { max: 10, windowMs: 60 * 60 * 1000, message: 'You have asked for access to chats 10 times this hour. Try again later.' },
  chat: { max: 3, windowMs: 24 * 60 * 60 * 1000, message: 'You have asked for access to this chat 3 times today. Try again tomorrow.' },
} as const;
export type RateLimitScope = keyof typeof RATE_LIMITS;

/**
 * The first limit a person is over, with the seconds until it lets another request through, or
 * null. `counts` holds, per scope, how many requests are in its window and when the oldest was.
 */
export function overLimit(
  counts: Record<RateLimitScope, { count: number; oldest: Date | null }>,
  now: Date = new Date(),
): { scope: RateLimitScope; message: string; retryAfterSeconds: number } | null {
  for (const scope of Object.keys(RATE_LIMITS) as RateLimitScope[]) {
    const limit = RATE_LIMITS[scope];
    const { count, oldest } = counts[scope];
    if (count >= limit.max && oldest) return { scope, message: limit.message, retryAfterSeconds: retryAfterSeconds(oldest, limit.windowMs, now) };
  }
  return null;
}

/**
 * A note holds none of: C0 and C1 controls (newlines and tabs too), the line and paragraph
 * separators, and the bidirectional embeddings, overrides and isolates, which can make a note
 * read differently from what it holds. For `@Matches`; the DTO also caps its length.
 */
export const NOTE_PATTERN = /^[^\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]*$/u;

export const NOTE_PATTERN_MESSAGE =
  'note must be one line of plain text: no newlines, tabs, control characters or bidirectional controls';

/** Whether a note holds only characters it may. */
export function noteIsPlain(note: string): boolean {
  return NOTE_PATTERN.test(note);
}

/** A note as stored: trimmed, and null when nothing is left. The DTO has checked it already. */
export function storedNote(note: string | null | undefined): string | null {
  const trimmed = (note ?? '').trim();
  return trimmed ? trimmed : null;
}

const RANK: Record<ChatMemberAccess, number> = { view: 1, reply: 2 };

/** Whether `access` covers `wanted`: reply covers view. */
export function covers(access: ChatMemberAccess | 'owner' | null | undefined, wanted: ChatMemberAccess): boolean {
  if (access === 'owner') return true;
  return !!access && RANK[access] >= RANK[wanted];
}

/** The stronger of two accesses. */
export function stronger(a: ChatMemberAccess | null | undefined, b: ChatMemberAccess): ChatMemberAccess {
  return a && RANK[a] > RANK[b] ? a : b;
}

/**
 * What an approval gives: the requested access, or the lower one the answerer chose. Null when
 * the answerer asked for more than was requested, which an approval can't give.
 */
export function grantFor(requested: ChatMemberAccess, chosen: ChatMemberAccess | undefined): ChatMemberAccess | null {
  const granted = chosen ?? requested;
  return RANK[granted] <= RANK[requested] ? granted : null;
}

/** A request's status as of `now`: an open one past its `expiresAt` has expired. */
export function statusAt(request: { status: AccessRequestStatus; expiresAt: Date }, now: Date = new Date()): AccessRequestStatus {
  return request.status === 'open' && request.expiresAt.getTime() <= now.getTime() ? 'expired' : request.status;
}

/** Who answers for a chat: its creator while they are in the workspace, else its owners and admins. */
export type AskFrom = 'creator' | 'admins';

export function askFrom(creatorIsMember: boolean): AskFrom {
  return creatorIsMember ? 'creator' : 'admins';
}

/**
 * Whether a person may answer a request: the chat's creator while they are a member of the
 * workspace; once they have left, its owners and admins. Never the requester themselves, so an
 * owner or admin can't let themselves into a chat whose creator left.
 */
export function canAnswer(input: {
  callerId: string;
  callerRole: WorkspaceRole;
  creatorId: string;
  creatorIsMember: boolean;
  requesterId: string;
}): boolean {
  if (input.callerId === input.requesterId) return false;
  if (input.creatorIsMember) return input.callerId === input.creatorId;
  return input.callerRole === 'owner' || input.callerRole === 'admin';
}

/**
 * What a person may ask for, given their access now: the accesses they lack. None for the
 * creator or a member who can reply already.
 */
export function requestable(current: ChatMemberAccess | 'owner' | null): ChatMemberAccess[] {
  if (current === 'owner' || current === 'reply') return [];
  return current === 'view' ? ['reply'] : ['view', 'reply'];
}

/**
 * Whether the `403` should offer "Request access": a signed-in person (not an API key) who lacks
 * some access, has no request open on the chat, and whom someone other than them can answer.
 */
export function canRequestAccess(input: {
  apiKey: boolean;
  current: ChatMemberAccess | 'owner' | null;
  hasOpenRequest: boolean;
  someoneCanAnswer: boolean;
}): boolean {
  return !input.apiKey && !input.hasOpenRequest && input.someoneCanAnswer && requestable(input.current).length > 0;
}

/**
 * Seconds until a rate limit lets another request through: when the oldest request in the
 * window leaves it. At least 1.
 */
export function retryAfterSeconds(oldestInWindow: Date, windowMs: number, now: Date = new Date()): number {
  return Math.max(1, Math.ceil((oldestInWindow.getTime() + windowMs - now.getTime()) / 1000));
}
