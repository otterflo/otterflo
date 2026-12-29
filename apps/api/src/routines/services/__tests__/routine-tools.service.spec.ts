import type { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import { workspaceLinks } from '../../../common/lib/app-links.js';
import type { Run } from '../../../runs/entities/run.entity.js';
import type { RoutineDto } from '../../dto/routines.dto.js';
import type { Raise } from '../../lib/routine-raises.js';
import type { RoutineFoldersService } from '../routine-folders.service.js';
import { routineForAgent, RoutineToolsService } from '../routine-tools.service.js';
import type { RoutinesService } from '../routines.service.js';

const WS = '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41';
const ID = '7d3f2c1a-5b6e-4f70-8a9b-0c1d2e3f4a5b';
const WEB = 'https://app.acme.example';
const links = workspaceLinks(WEB, 'acme');
const actor = { userId: 'u1', name: 'Alex Morgan', email: 'alex@acme.example', apiKey: { id: 'k1', name: 'Key', workspaceId: WS } } as Actor;

const dto = {
  id: ID,
  name: 'Weekly digest',
  description: null,
  folder: { teamId: 'team-1', projectId: null, path: '/Marketing' },
  owner: { userId: 'u1', name: 'Alex Morgan' },
  agent: { id: 'otterflo' },
  mode: 'ask_before_changes',
  budget: { maxCostCents: null, maxMinutes: null },
  instruction: 'Sum up the week.',
  action: { kind: 'chat' },
  triggers: [{ id: 't1', kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }],
  limits: { maxLanesAtOnce: 3, maxRunsPerDay: 10 },
  lanes: [],
  keeper: null,
  state: 'active',
  pausedReason: null,
  runsToday: 0,
  nextRunAt: '2026-12-07T09:00:00.000Z',
  lastFiring: null,
  canEdit: true,
} as unknown as RoutineDto;

const service = () =>
  new RoutineToolsService(
    {} as DataSource,
    { list: async () => [dto], get: async () => dto, update: async () => dto } as unknown as RoutinesService,
    { teams: async () => new Map() } as unknown as RoutineFoldersService,
  );

describe('the routine tools give each routine its page in the app (url)', () => {
  it('adds url to what an agent sees of a routine, and nothing else changes', () => {
    const shown = routineForAgent(dto, links);
    expect(shown.url).toBe(`${WEB}/w/acme/routines/weekly-digest-7d3f2c1a5b6e4f708a9b0c1d2e3f4a5b`);
    const { url: _url, ...rest } = shown;
    expect(rest).toEqual(routineForAgent(dto, null));
    expect(routineForAgent(dto, null)).not.toHaveProperty('url');
  });

  it('list_routines and update_routine answer with url', async () => {
    const tools = service().for(actor, null, async () => null, async () => links);
    const listed = (await tools.list({})) as { routines: Array<{ id: string; url?: string }> };
    expect(listed.routines.map((routine) => routine.url)).toEqual([routineForAgent(dto, links).url]);
    const updated = (await tools.update({ id: ID, instruction: 'Sum up the week, shorter.' })) as { routine: { url?: string } };
    expect(updated.routine.url).toBe(routineForAgent(dto, links).url);
    // Without links: no url.
    const plain = (await service().for(actor, null, async () => null).list({})) as { routines: object[] };
    expect(plain.routines[0]).not.toHaveProperty('url');
  });
});

describe("a routine an agent makes or changes runs at most in the agent's own mode (contracts/routines.md, \"MCP tools\")", () => {
  const made: Array<{ body: Record<string, unknown>; options: unknown }> = [];
  const changed: Array<Record<string, unknown>> = [];
  const paused: string[] = [];
  const full = { ...dto, mode: 'full_access' } as unknown as RoutineDto;
  const team = { id: 'team-1', name: 'Marketing', key: 'MKT', rootId: 'root-1' };
  const tools = (mode: Run['mode'] | null, current: RoutineDto = dto) =>
    new RoutineToolsService(
      {} as DataSource,
      {
        get: async () => current,
        create: async (_actor: Actor, _ws: string, body: Record<string, unknown>, options: unknown) => {
          made.push({ body, options });
          return current;
        },
        update: async (_actor: Actor, _id: string, body: Record<string, unknown>) => {
          changed.push(body);
          return current;
        },
        pause: async (_actor: Actor, id: string) => {
          paused.push(id);
          return { ...current, state: 'paused' };
        },
      } as unknown as RoutinesService,
      { teams: async () => new Map([[team.id, team]]) } as unknown as RoutineFoldersService,
    ).for(actor, mode ? async () => ({ id: 'run-1', mode, routineId: null }) as Run : null, async () => null);
  const triggers = [{ kind: 'webhook' as const }];

  it("makes a routine in the caller's mode when none is named, and refuses a higher one", async () => {
    await tools('auto').create({ name: 'Monday report', team: 'Marketing', instruction: 'Sum up.', triggers });
    expect(made.at(-1)).toMatchObject({ options: { defaultMode: 'auto' } });
    expect(made.at(-1)!.body).not.toHaveProperty('mode');
    await expect(tools('auto').create({ name: 'Report', team: 'Marketing', instruction: 'Sum up.', triggers, mode: 'full_access' })).rejects.toThrow(
      'You work in Auto, so a routine you make can run in Auto at most.',
    );
    await tools('auto').create({ name: 'Report', team: 'Marketing', instruction: 'Sum up.', triggers, mode: 'accept_edits' });
    expect(made.at(-1)!.body).toMatchObject({ mode: 'accept_edits' });
    // A connected agent's mode, or a key's default, counts the same way.
    const connected = { ...actor, connection: { id: 'c1', agent: { id: 'cursor', name: 'Cursor' }, device: null, mode: 'ask_before_changes' } } as Actor;
    const viaConnection = new RoutineToolsService(
      {} as DataSource,
      { create: async (_a: Actor, _w: string, body: Record<string, unknown>, options: unknown) => (made.push({ body, options }), dto) } as unknown as RoutinesService,
      { teams: async () => new Map([[team.id, team]]) } as unknown as RoutineFoldersService,
    ).for(connected, null, async () => null);
    await expect(viaConnection.create({ name: 'R', team: 'Marketing', instruction: 'I.', triggers, mode: 'auto' })).rejects.toThrow('You work in Ask before changes');
  });

  it("changes only a routine at or below the caller's mode, but pauses any", async () => {
    await expect(tools('auto', full).update({ id: ID, instruction: 'Do more.' })).rejects.toThrow('This routine runs in Full access, more than Auto, the mode you work in, so you can only pause it.');
    await expect(tools('auto', full).update({ id: ID, state: 'active' })).rejects.toThrow('so you can only pause it');
    await expect(tools('auto').update({ id: ID, mode: 'full_access' })).rejects.toThrow('This routine runs in Full access');
    await tools('auto', full).update({ id: ID, state: 'paused' });
    expect(paused).toEqual([ID]);
    // Lowering a routine to the caller's mode is a change it may make.
    await tools('auto', full).update({ id: ID, mode: 'auto', instruction: 'Do less.' });
    expect(changed.at(-1)).toMatchObject({ mode: 'auto', instruction: 'Do less.' });
  });

  it('keeps plugin and GitHub triggers by their id, and adds neither: people choose those', async () => {
    await tools('auto').update({ id: ID, triggers: [{ id: 'gh', kind: 'github' }, { id: 'mail', kind: 'plugin' }, { id: 't1', kind: 'schedule', cron: '0 9 * * 2' }] });
    expect(changed.at(-1)).toEqual({ triggers: [{ id: 'gh', kind: 'github' }, { id: 'mail', kind: 'plugin' }, { id: 't1', kind: 'schedule', cron: '0 9 * * 2' }] });
    await expect(tools('auto').update({ id: ID, triggers: [{ kind: 'github' }] })).rejects.toThrow(/^GitHub triggers are chosen in the routine's editor/);
    await expect(tools('auto').update({ id: ID, triggers: [{ kind: 'plugin' }] })).rejects.toThrow(/^Plugin triggers are chosen in the routine's editor/);
    await expect(tools('auto').create({ name: 'R', team: 'Marketing', instruction: 'I.', triggers: [{ kind: 'github' }] })).rejects.toThrow(/^GitHub triggers/);
  });
});

describe('says which routine a call made or changed, once that is saved (contracts/agent-runs.md, "Events")', () => {
  type Options = { saved?: () => void };
  const paused = { ...dto, state: 'paused' } as RoutineDto;
  /** The tools over a routines service that changes something, or finds it so already, as each test says. */
  const tools = (changes: { update?: boolean; pause?: boolean }, refuses = false) => {
    const heard: unknown[] = [];
    const calls = new RoutineToolsService(
      {} as DataSource,
      {
        get: async () => dto,
        create: async () => dto,
        update: async (_actor: Actor, _id: string, _body: unknown, options: Options) => {
          if (changes.update) options.saved?.();
          return dto;
        },
        pause: async (_actor: Actor, _id: string, options: Options) => {
          if (refuses) throw new Error('no longer yours');
          if (changes.pause) options.saved?.();
          return paused;
        },
      } as unknown as RoutinesService,
      { teams: async () => new Map([['team-1', { id: 'team-1', name: 'Marketing', key: 'MKT', rootId: 'root-1' }]]) } as unknown as RoutineFoldersService,
    ).for(actor, null, async () => null);
    calls.onDone = (notice) => heard.push(notice.item);
    return { calls, heard };
  };
  const changed = { kind: 'routine', id: ID, change: 'changed' };

  it('says so once a call, and not for one that changed nothing', async () => {
    const both = tools({ update: true, pause: true });
    await both.calls.update({ id: ID, instruction: 'Shorter.', state: 'paused' });
    expect(both.heard).toEqual([changed]);
    const one = tools({ pause: true });
    await one.calls.update({ id: ID, instruction: 'Sum up the week.', state: 'paused' });
    expect(one.heard).toEqual([changed]);
    const none = tools({});
    await none.calls.update({ id: ID, instruction: 'Sum up the week.', state: 'paused' });
    expect(none.heard).toEqual([]);
    const made = tools({});
    await made.calls.create({ name: 'Weekly digest', team: 'Marketing', instruction: 'Sum up.', triggers: [{ kind: 'webhook' }] });
    expect(made.heard).toEqual([{ kind: 'routine', id: ID, change: 'created' }]);
  });

  it('says so when its fields were saved and the rest was refused', async () => {
    const half = tools({ update: true }, true);
    await expect(half.calls.update({ id: ID, instruction: 'Shorter.', state: 'paused' })).rejects.toThrow('no longer yours');
    expect(half.heard).toEqual([changed]);
  });
});

describe("a call that gives a routine more asks a person first (contracts/routines.md, \"A routine's own rules\")", () => {
  const team = { id: 'team-1', name: 'Marketing', key: 'MKT', rootId: 'root-1' };
  const more = { kind: 'mode' as const, from: 'Ask before changes', to: 'Auto' };
  const saved: Array<{ asked?: ReadonlySet<string>; onlyTeam?: string | null }> = [];
  let looked = 0;
  const tools = (options: { mode?: Run['mode']; routineId?: string | null; raises?: Raise[]; caller?: Actor; scope?: { id: string; name: string }; answered?: (args: object) => { approvalId: string } | null } = {}) =>
    new RoutineToolsService(
      { query: async (_sql: string, [id]: string[]) => (id === 'a-1' ? [{ raises: ['mode'] }] : []) } as unknown as DataSource,
      {
        get: async () => dto,
        raisesOf: async () => ((looked += 1), { raises: options.raises ?? [more], fields: ['mode', 'instruction', 'limits'] }),
        raisesOverNamesakes: async () => ((looked += 1), { raises: options.raises ?? [more], namesakes: 1 }),
        update: async (_actor: Actor, _id: string, _body: object, how: { asked?: ReadonlySet<string> }) => (saved.push(how), dto),
        create: async (_actor: Actor, _workspaceId: string, _body: object, how: { asked?: ReadonlySet<string>; onlyTeam?: string | null }) => (saved.push(how), dto),
      } as unknown as RoutinesService,
      { teams: async () => new Map([[team.id, team]]) } as unknown as RoutineFoldersService,
    ).for(
      options.caller ?? actor,
      options.caller ? null : async () => ({ id: 'run-1', mode: options.mode ?? 'auto', routineId: options.routineId ?? null }) as Run,
      async () => options.scope ?? null,
      undefined,
      { id: 'otterflo', name: 'Otterflo' },
      options.answered,
    );
  const made = { name: 'Weekly digest', team: 'Marketing', instruction: 'Sum up.', triggers: [{ kind: 'webhook' }], mode: 'auto' };

  it('says what it raises, what else it changes, and keeps the first with the card', async () => {
    expect(await tools().rule('update_routine', { id: ID, mode: 'auto', instruction: 'More.', maxRunsPerDay: 5 })).toEqual({
      alwaysAsk: true,
      card: {
        title: 'Raise the limits of “Weekly digest”',
        details: 'Otterflo wants to raise its mode from Ask before changes to Auto. It also changes its instructions and runs a day.',
        card: { kind: 'routine', routineId: ID, raises: ['mode'] },
      },
    });
    expect(await tools({ raises: [{ kind: 'resume', pausedBy: 'Dana Brooks' }, more] }).rule('create_routine', made)).toEqual({
      alwaysAsk: true,
      card: {
        title: 'Make another “Weekly digest”',
        details: 'Otterflo wants a second one with more: mode from Ask before changes to Auto. Dana Brooks paused the first.',
        card: { kind: 'routine', routineId: null, raises: ['resume', 'mode'] },
      },
    });
    const connected = { ...actor, connection: { id: 'c1', agent: { id: 'claude-code', name: 'Claude Code' }, device: 'Alex’s Mac', mode: 'auto' } } as Actor;
    expect((await tools({ caller: connected }).rule('update_routine', { id: ID, mode: 'auto' }))?.card?.details).toMatch(/^Otterflo on Alex’s Mac wants to raise/);
  });

  it('asks nobody about a call that raises nothing, or that the tool refuses itself', async () => {
    expect(await tools({ raises: [] }).rule('update_routine', { id: ID, mode: 'ask_before_changes' })).toBeNull();
    expect(await tools({ raises: [] }).rule('create_routine', made)).toBeNull();
    looked = 0;
    // Nothing in these can raise anything: not even looked up.
    for (const args of [{ id: ID, instruction: 'Less.' }, { id: ID, state: 'paused' }, { id: ID, triggers: [{ kind: 'webhook' }] }]) expect(await tools().rule('update_routine', args)).toBeNull();
    expect(await tools().rule('list_routines', {})).toBeNull();
    // Above the mode its agent works in, and from a run a routine started.
    expect(await tools({ mode: 'accept_edits' }).rule('update_routine', { id: ID, mode: 'auto' })).toBeNull();
    expect(await tools({ mode: 'accept_edits' }).rule('create_routine', made)).toBeNull();
    expect(await tools({ routineId: 'r-1' }).rule('update_routine', { id: ID, mode: 'auto' })).toBeNull();
    expect(await tools({ routineId: 'r-1' }).rule('create_routine', made)).toBeNull();
    expect(looked).toBe(0);
  });

  it('saves a change with what its person was asked about on the card that let it through, and nothing for a call nobody was asked about', async () => {
    const call = { id: ID, mode: 'auto' as const };
    await tools({ answered: (args) => (args === call ? { approvalId: 'a-1' } : null) }).update(call);
    expect(saved.at(-1)!.asked).toEqual(new Set(['mode']));
    // The same words in another call: not the one that was allowed.
    await tools({ answered: (args) => (args === call ? { approvalId: 'a-1' } : null) }).update({ ...call });
    expect(saved.at(-1)!.asked).toEqual(new Set());
    // Allowed on a card that said nothing of a raise.
    await tools({ answered: () => ({ approvalId: 'a-2' }) }).update(call);
    expect(saved.at(-1)!.asked).toEqual(new Set());
    await tools().update(call);
    expect(saved.at(-1)!.asked).toEqual(new Set());
  });

  it('makes a second routine of a name the same way, against the ones its agent sees', async () => {
    const call = made as Parameters<ReturnType<typeof tools>['create']>[0];
    await tools({ answered: (args) => (args === call ? { approvalId: 'a-1' } : null) }).create(call);
    expect(saved.at(-1)).toMatchObject({ asked: new Set(['mode']), onlyTeam: null });
    // Nobody was asked, though it raises nothing now: checked again as it is saved.
    await tools({ scope: { id: team.id, name: team.name } }).create(call);
    expect(saved.at(-1)).toMatchObject({ asked: new Set(), onlyTeam: team.id });
  });
});
