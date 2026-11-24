import { describe, expect, it } from 'vitest';
import {
  ACCESS_REQUEST_TTL_MS,
  askFrom,
  canAnswer,
  canRequestAccess,
  covers,
  grantFor,
  noteIsPlain,
  overLimit,
  RATE_LIMITS,
  requestable,
  retryAfterSeconds,
  statusAt,
  storedNote,
  stronger,
} from '../access-requests.js';

const PRIYA = 'priya';
const SAM = 'sam';
const DANA = 'dana';

describe('access requests', () => {
  it('expires after 7 days', () => {
    expect(ACCESS_REQUEST_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);
    const now = new Date('2026-11-23T12:00:00Z');
    expect(statusAt({ status: 'open', expiresAt: new Date('2026-11-23T12:00:01Z') }, now)).toBe('open');
    expect(statusAt({ status: 'open', expiresAt: now }, now)).toBe('expired');
    // Answered ones keep their status past their time.
    expect(statusAt({ status: 'denied', expiresAt: new Date('2026-11-01T00:00:00Z') }, now)).toBe('denied');
  });

  it('lets people ask only for access they lack', () => {
    expect(requestable(null)).toEqual(['view', 'reply']);
    expect(requestable('view')).toEqual(['reply']);
    expect(requestable('reply')).toEqual([]);
    expect(requestable('owner')).toEqual([]);
  });

  it('approves at the requested access or lower, never higher', () => {
    expect(grantFor('reply', undefined)).toBe('reply');
    expect(grantFor('reply', 'view')).toBe('view');
    expect(grantFor('view', undefined)).toBe('view');
    expect(grantFor('view', 'view')).toBe('view');
    expect(grantFor('view', 'reply')).toBeNull();
  });

  it('compares accesses: reply covers view, the creator covers both', () => {
    expect(covers('reply', 'view')).toBe(true);
    expect(covers('view', 'reply')).toBe(false);
    expect(covers('owner', 'reply')).toBe(true);
    expect(covers(null, 'view')).toBe(false);
    expect(stronger('reply', 'view')).toBe('reply');
    expect(stronger(null, 'view')).toBe('view');
    expect(stronger('view', 'reply')).toBe('reply');
  });

  describe('who answers', () => {
    const base = { creatorId: PRIYA, requesterId: SAM };

    it('is the creator while they are in the workspace, and nobody else', () => {
      expect(askFrom(true)).toBe('creator');
      expect(canAnswer({ ...base, callerId: PRIYA, callerRole: 'member', creatorIsMember: true })).toBe(true);
      expect(canAnswer({ ...base, callerId: DANA, callerRole: 'admin', creatorIsMember: true })).toBe(false);
      expect(canAnswer({ ...base, callerId: DANA, callerRole: 'owner', creatorIsMember: true })).toBe(false);
    });

    it('is the owners and admins once the creator has left', () => {
      expect(askFrom(false)).toBe('admins');
      expect(canAnswer({ ...base, callerId: DANA, callerRole: 'admin', creatorIsMember: false })).toBe(true);
      expect(canAnswer({ ...base, callerId: DANA, callerRole: 'owner', creatorIsMember: false })).toBe(true);
      expect(canAnswer({ ...base, callerId: 'lena', callerRole: 'member', creatorIsMember: false })).toBe(false);
    });

    it('is never the requester, admin or not', () => {
      expect(canAnswer({ creatorId: PRIYA, requesterId: DANA, callerId: DANA, callerRole: 'admin', creatorIsMember: false })).toBe(false);
    });
  });

  it('offers "Request access" to a signed-in person without an open request whom someone can answer', () => {
    const base = { apiKey: false, current: null, hasOpenRequest: false, someoneCanAnswer: true } as const;
    expect(canRequestAccess(base)).toBe(true);
    expect(canRequestAccess({ ...base, current: 'view' })).toBe(true);
    expect(canRequestAccess({ ...base, current: 'reply' })).toBe(false);
    expect(canRequestAccess({ ...base, apiKey: true })).toBe(false);
    expect(canRequestAccess({ ...base, hasOpenRequest: true })).toBe(false);
    expect(canRequestAccess({ ...base, someoneCanAnswer: false })).toBe(false);
  });

  describe('notes', () => {
    it('are trimmed, and stored as null when empty', () => {
      expect(storedNote('  Picking up the Q4 review  ')).toBe('Picking up the Q4 review');
      expect(storedNote('   ')).toBeNull();
      expect(storedNote(undefined)).toBeNull();
      expect(storedNote(null)).toBeNull();
    });

    it('hold no control characters, separators or bidirectional controls', () => {
      expect(noteIsPlain('Picking up the Q4 review, thanks! 👩‍💻 Ünïcode is fine')).toBe(true);
      expect(noteIsPlain('')).toBe(true);
      for (const code of [0x00, 0x07, 0x09, 0x0a, 0x0d, 0x1b, 0x1f, 0x7f, 0x85, 0x9f, 0x2028, 0x2029, 0x202a, 0x202e, 0x2066, 0x2069]) {
        expect(noteIsPlain(`before ${String.fromCodePoint(code)} after`), `U+${code.toString(16).padStart(4, '0')}`).toBe(false);
      }
    });
  });

  describe('rate limits', () => {
    const now = new Date('2026-11-23T12:00:00Z');
    const none = { count: 0, oldest: null };

    it('allows up to 10 an hour across chats and 3 a day on one chat', () => {
      expect(RATE_LIMITS.person).toMatchObject({ max: 10, windowMs: 60 * 60 * 1000 });
      expect(RATE_LIMITS.chat).toMatchObject({ max: 3, windowMs: 24 * 60 * 60 * 1000 });
      expect(overLimit({ person: { count: 9, oldest: now }, chat: { count: 2, oldest: now } }, now)).toBeNull();
      expect(overLimit({ person: none, chat: none }, now)).toBeNull();
    });

    it('says which limit and how long to wait', () => {
      const tenMinutesAgo = new Date(now.getTime() - 10 * 60 * 1000);
      expect(overLimit({ person: { count: 10, oldest: tenMinutesAgo }, chat: none }, now)).toEqual({
        scope: 'person',
        message: RATE_LIMITS.person.message,
        retryAfterSeconds: 50 * 60,
      });
      const anHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
      expect(overLimit({ person: { count: 3, oldest: anHourAgo }, chat: { count: 3, oldest: anHourAgo } }, now)).toMatchObject({
        scope: 'chat',
        retryAfterSeconds: 23 * 60 * 60,
      });
    });

    it('waits at least a second', () => {
      expect(retryAfterSeconds(new Date(now.getTime() - 60 * 60 * 1000), 60 * 60 * 1000, now)).toBe(1);
    });
  });
});
