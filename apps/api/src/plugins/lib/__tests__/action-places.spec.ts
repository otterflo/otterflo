import { describe, expect, it, vi } from 'vitest';
import { openPlaces, type PlaceReader, whereOf } from '../action-places.js';
import type { LatelyWhere } from '../lately.js';

const CHAT = '11111111-1111-4111-8111-111111111111';
const OTHER_CHAT = '22222222-2222-4222-8222-222222222222';
const ROUTINE = '33333333-3333-4333-8333-333333333333';
const OTHER_ROUTINE = '44444444-4444-4444-8444-444444444444';
const chat = (chatId: string): LatelyWhere => ({ kind: 'chat', chatId });
const task = (taskId: string): LatelyWhere => ({ kind: 'task', taskId, title: null });
const routine = (routineId: string, name: string): LatelyWhere => ({ kind: 'routine', routineId, name });

const member: PlaceReader = { workspaceId: 'ws', userId: 'sam', role: 'member', teamIds: new Set(['general', 'sales']) };
/** A database where Sam reads one chat, and Sales holds one task and one routine. */
const database = () =>
  vi.fn(async (sql: string, _params: unknown[]) => {
    if (sql.includes('"chats"')) return [{ id: CHAT }];
    if (sql.includes('"task_ids"')) return [{ id: 'SAL-1' }];
    return [{ id: ROUTINE }];
  });
const ALL = [chat(CHAT), chat(OTHER_CHAT), chat(CHAT), task('SAL-1'), task('FIN-2'), routine(ROUTINE, 'Weekly deal review'), routine(OTHER_ROUTINE, 'Close the books'), null];

describe('whereOf', () => {
  it('names what a run worked for: its routine first, then its task, then its chat', () => {
    expect(whereOf({ routine_id: ROUTINE, routine_name: 'Weekly deal review', task_id: 'SAL-1', chat_id: CHAT })).toEqual(routine(ROUTINE, 'Weekly deal review'));
    // A routine that is gone has no name any more.
    expect(whereOf({ routine_id: ROUTINE, routine_name: null })).toEqual(routine(ROUTINE, ''));
    expect(whereOf({ routine_id: null, task_id: 'SAL-1', chat_id: CHAT })).toEqual(task('SAL-1'));
    expect(whereOf({ chat_id: CHAT })).toEqual(chat(CHAT));
    expect(whereOf({})).toBeNull();
  });
});

describe('openPlaces', () => {
  it('keeps the places a member can open and drops the others, with one lookup per kind', async () => {
    const query = database();
    const shown = await openPlaces(query, member, ALL);
    expect(ALL.map(shown)).toEqual([chat(CHAT), null, chat(CHAT), task('SAL-1'), null, routine(ROUTINE, 'Weekly deal review'), null, null]);
    expect(query).toHaveBeenCalledTimes(3);
    // Each place asked for once, among the member's own teams.
    expect(query.mock.calls.map(([, params]) => params)).toEqual([
      [[CHAT, OTHER_CHAT], 'ws', 'sam'],
      ['ws', ['SAL-1', 'FIN-2'], ['general', 'sales']],
      ['ws', [ROUTINE, OTHER_ROUTINE], ['general', 'sales']],
    ]);
  });

  it('leaves owners and admins every task and routine, and only the chats they read', async () => {
    for (const role of ['owner', 'admin'] as const) {
      const query = database();
      const shown = await openPlaces(query, { ...member, role, teamIds: new Set() }, ALL);
      expect(ALL.map(shown)).toEqual([chat(CHAT), null, chat(CHAT), task('SAL-1'), task('FIN-2'), routine(ROUTINE, 'Weekly deal review'), routine(OTHER_ROUTINE, 'Close the books'), null]);
      expect(query).toHaveBeenCalledTimes(1);
    }
  });

  it('finds a task by its ID however it was written, and asks nothing when nothing has a place', async () => {
    const shown = await openPlaces(database(), member, [task('sal-1')]);
    expect(shown(task('sal-1'))).toEqual(task('sal-1'));
    const query = database();
    expect((await openPlaces(query, member, [null, null]))(null)).toBeNull();
    expect(query).not.toHaveBeenCalled();
  });
});
