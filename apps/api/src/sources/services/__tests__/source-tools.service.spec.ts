import type { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import { workspaceLinks } from '../../../common/lib/app-links.js';
import type { SourceUsesService } from '../../../sharing/services/source-uses.service.js';
import type { Source } from '../../entities/source.entity.js';
import { SourceToolsService } from '../source-tools.service.js';
import type { SourcesService } from '../sources.service.js';

const WS = '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41';
const ID = '6f1c3d20-1111-4222-8333-944455556666';
const COMPACT = '6f1c3d20111142228333944455556666';
const WEB = 'https://app.acme.example';
const links = workspaceLinks(WEB, 'acme');
const actor = { userId: 'u1', name: 'Alex Morgan', email: 'alex@acme.example', apiKey: { id: 'k1', name: 'Key', workspaceId: WS } } as Actor;

const source = { id: ID, name: 'Prod database', kind: 'postgres', teamId: 'team-1', schemas: ['public'], catalog: null, rules: {} } as unknown as Source;
const viewer = { teams: new Map([['team-1', { id: 'team-1', name: 'Marketing', key: 'MKT' }]]) };

/** The tools over a fake sources service: one database with a contacts table and an orders table in another schema. */
function tools(withLinks: boolean) {
  const sources = {
    forTools: async () => ({ viewer, sources: [source] }),
    toDto: () => ({ id: ID, name: 'Prod database', kind: 'postgres', folder: { name: 'Marketing' }, status: 'connected', tables: 2, audience: { name: 'Everyone' } }),
    audienceOf: () => null,
    describe: () => ({
      audience: { name: 'Everyone' },
      tables: [
        { schema: 'public', name: 'contacts', rows: 12, columns: [{ name: 'email', access: 'masked' }] },
        { schema: 'sales', name: 'orders', rows: 40, columns: [{ name: 'total', access: 'visible' }] },
      ],
    }),
  } as unknown as SourcesService;
  return new SourceToolsService(sources, {} as SourceUsesService, {} as DataSource).for(actor, async () => null, withLinks ? async () => links : undefined);
}

describe('the data source tools give each database and table its page in the app (url)', () => {
  it('list_sources: each database has its page in Plugins', async () => {
    const listed = (await tools(true).list({})) as { sources: Array<{ name: string; url?: string }> };
    expect(listed.sources).toEqual([expect.objectContaining({ name: 'Prod database', url: `${WEB}/w/acme/plugins/prod-database-${COMPACT}` })]);
  });

  it('describe_source: the database, and each table open in Files', async () => {
    const all = (await tools(true).describe({ source: 'Prod database' })) as { url: string; tables: Array<{ name: string; url: string }> };
    expect(all.url).toBe(`${WEB}/w/acme/plugins/prod-database-${COMPACT}`);
    expect(all.tables.map((table) => [table.name, table.url])).toEqual([
      ['contacts', `${WEB}/w/acme/tables/prod-database-${COMPACT}/public.contacts`],
      ['sales.orders', `${WEB}/w/acme/tables/prod-database-${COMPACT}/sales.orders`],
    ]);
    const one = (await tools(true).describe({ source: 'Prod database', table: 'sales.orders' })) as { table: { name: string; rows: number; url: string } };
    expect(one.table).toMatchObject({ name: 'orders', rows: 40, url: `${WEB}/w/acme/tables/prod-database-${COMPACT}/sales.orders` });
  });

  it('answers without url when the server has no links', async () => {
    const listed = (await tools(false).list({})) as { sources: object[] };
    expect(listed.sources[0]).not.toHaveProperty('url');
    const all = (await tools(false).describe({ source: 'Prod database' })) as { tables: object[] };
    expect(all).not.toHaveProperty('url');
    expect(all.tables[0]).not.toHaveProperty('url');
  });
});
