import { describe, expect, it } from 'vitest';
import {
  ASK_AGAIN_AFTER_DENIAL_MS,
  askAgainAt,
  dayOf,
  JOIN_REQUEST_TTL_MS,
  JOIN_REQUESTS_PER_DAY,
  joinInboxItem,
  joinRequestStatusAt,
  overDailyRequests,
} from '../join-requests.js';
import { toInboxJoinRequestDto, toJoinRequestDto, type JoinRequestRow } from '../join-request-rows.js';

const ALEX = '11111111-1111-4111-8111-111111111111';
const JORDAN = '22222222-2222-4222-8222-222222222222';
const now = new Date('2026-11-24T12:00:00.000Z');
const ago = (ms: number) => new Date(now.getTime() - ms);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe('requests to join', () => {
  it('expire 30 days after they were made, unanswered', () => {
    expect(JOIN_REQUEST_TTL_MS).toBe(30 * DAY);
    expect(joinRequestStatusAt({ status: 'pending', expiresAt: new Date(now.getTime() + 1) }, now)).toBe('pending');
    expect(joinRequestStatusAt({ status: 'pending', expiresAt: now }, now)).toBe('expired');
    expect(joinRequestStatusAt({ status: 'approved', expiresAt: ago(DAY) }, now)).toBe('approved');
    expect(joinRequestStatusAt({ status: 'denied', expiresAt: ago(DAY) }, now)).toBe('denied');
  });

  it('may be made again 7 days after a denial', () => {
    expect(ASK_AGAIN_AFTER_DENIAL_MS).toBe(7 * DAY);
    expect(askAgainAt(null, now)).toBeNull();
    expect(askAgainAt(ago(DAY), now)).toEqual(new Date(now.getTime() + 6 * DAY));
    expect(askAgainAt(ago(7 * DAY), now)).toBeNull();
    expect(askAgainAt(ago(8 * DAY), now)).toBeNull();
  });

  it('are limited to 10 new ones a day, with the wait until the oldest leaves the window', () => {
    expect(JOIN_REQUESTS_PER_DAY).toBe(10);
    expect(overDailyRequests(9, ago(HOUR), now)).toBeNull();
    expect(overDailyRequests(10, ago(HOUR), now)).toBe(23 * 60 * 60);
    expect(overDailyRequests(12, ago(DAY), now)).toBe(1);
    expect(overDailyRequests(10, null, now)).toBeNull();
  });

  it('says days plainly', () => {
    expect(dayOf(new Date('2026-12-01T23:30:00.000Z'))).toBe('1 December 2026');
  });
});

describe('the Inbox of requests to join', () => {
  const pending = { status: 'pending' as const, createdAt: ago(2 * HOUR), answeredAt: null, answeredBy: null };
  const approvedByMe = { status: 'approved' as const, createdAt: ago(DAY), answeredAt: ago(HOUR), answeredBy: ALEX };
  const deniedByJordan = { status: 'denied' as const, createdAt: ago(DAY), answeredAt: ago(HOUR), answeredBy: JORDAN };
  const expired = { status: 'expired' as const, createdAt: ago(31 * DAY), answeredAt: null, answeredBy: null };

  it('shows pending requests and the ones the caller answered', () => {
    expect(joinInboxItem(pending, ALEX, 'all', null)).toEqual({ handledAt: null, at: pending.createdAt });
    expect(joinInboxItem(approvedByMe, ALEX, 'all', null)).toEqual({ handledAt: approvedByMe.answeredAt, at: approvedByMe.answeredAt });
    // Another owner's or admin's answer, or an expiry, takes it out.
    expect(joinInboxItem(deniedByJordan, ALEX, 'all', null)).toBeNull();
    expect(joinInboxItem(expired, ALEX, 'all', null)).toBeNull();
  });

  it('filters by open, handled and since', () => {
    expect(joinInboxItem(pending, ALEX, 'open', null)).not.toBeNull();
    expect(joinInboxItem(approvedByMe, ALEX, 'open', null)).toBeNull();
    expect(joinInboxItem(pending, ALEX, 'handled', null)).toBeNull();
    expect(joinInboxItem(approvedByMe, ALEX, 'handled', null)).not.toBeNull();
    expect(joinInboxItem(pending, ALEX, 'all', ago(HOUR))).toBeNull();
    expect(joinInboxItem(pending, ALEX, 'all', ago(3 * HOUR))).not.toBeNull();
    // A handled one counts from its answer.
    expect(joinInboxItem(approvedByMe, ALEX, 'all', ago(2 * HOUR))).not.toBeNull();
  });

  it('shows owners and admins who asks, and the person asking only their request', () => {
    const row: JoinRequestRow = {
      id: '33333333-3333-4333-8333-333333333333',
      workspace_id: '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41',
      user_id: JORDAN,
      status: 'pending',
      created_at: ago(HOUR),
      expires_at: ago(1),
      answered_at: null,
      answered_by: null,
      person_name: '',
      person_email: 'jordan@harbor.example',
      person_image: null,
      person_verified: false,
      answerer_name: null,
      answerer_email: null,
    };
    expect(toJoinRequestDto(row, now)).toEqual({ id: row.id, status: 'expired', createdAt: row.created_at, expiresAt: row.expires_at, answeredAt: null });
    expect(toInboxJoinRequestDto({ ...row, status: 'denied', answered_at: now, answered_by: ALEX, answerer_name: 'Alex Morgan' }, now, now)).toEqual({
      kind: 'join_request',
      request: {
        id: row.id,
        status: 'denied',
        person: { userId: JORDAN, name: 'jordan@harbor.example', email: 'jordan@harbor.example', image: null, emailVerified: false },
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        answeredAt: now,
        answeredBy: { userId: ALEX, name: 'Alex Morgan' },
      },
      handledAt: now,
    });
  });
});
