import type { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import { workspaceLinks } from '../../../common/lib/app-links.js';
import type { Run } from '../../../runs/entities/run.entity.js';
import type { RoutineDto } from '../../dto/routines.dto.js';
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
});
