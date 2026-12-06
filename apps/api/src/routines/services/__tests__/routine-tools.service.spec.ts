import type { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import { workspaceLinks } from '../../../common/lib/app-links.js';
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
