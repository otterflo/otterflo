import { Injectable } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import { notFound } from '../../common/lib/errors.js';
import { levelsFor, levelsOf } from '../../sharing/lib/source-uses.js';
import { SourceUsesService } from '../../sharing/services/source-uses.service.js';
import type { Source } from '../entities/source.entity.js';
import type { SourceToolset } from '../lib/source-tools.js';
import { DEFAULT_MAX_ROWS, type SourceScope, SourcesService, type Viewer } from './sources.service.js';

/**
 * The MCP tools' work, for one caller: a key's owner, or a run's person. A task run reaches the
 * sources in its task's team folder only, as its file tools reach that folder only. A run's
 * describe and query record the audience they run as first, for its chat's hidden parts
 * (contracts/chat-sharing.md): if that fails, so does the call.
 */
@Injectable()
export class SourceToolsService {
  constructor(
    private readonly sources: SourcesService,
    private readonly uses: SourceUsesService,
  ) {}

  for(actor: Actor, scope: () => Promise<SourceScope | null>): SourceToolset {
    const workspaceId = actor.apiKey?.workspaceId ?? actor.activeWorkspaceId ?? '';
    const reach = async () => this.sources.forTools(actor, workspaceId, await scope());
    const find = async (ref: string): Promise<{ source: Source; viewer: Viewer }> => {
      const { viewer, sources } = await reach();
      const wanted = ref.trim().toLowerCase();
      const source = sources.find((row) => row.id === ref.trim()) ?? sources.find((row) => row.name.toLowerCase() === wanted);
      if (!source) throw notFound(`No source named ${ref} here. Use list_sources to see the ones you can query.`);
      return { source, viewer };
    };
    /** The asker's audience on a source; a run's describe records it first, with the levels it shows. */
    const describeAs = async (source: Source, viewer: Viewer) => {
      const audience = this.sources.audienceOf(source, viewer);
      const audienceId = audience?.id ?? null;
      if (actor.run) await this.uses.recordCall(actor.run.id, { sourceId: source.id, audienceId, levels: levelsFor(source, audienceId) });
      return audience;
    };
    return {
      list: async ({ team }) => {
        const { viewer, sources } = await reach();
        const wanted = team?.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
        return {
          sources: sources
            .filter((row) => {
              if (!wanted) return true;
              const folder = viewer.teams.get(row.teamId);
              return !!folder && (folder.name.toLowerCase() === wanted || folder.key.toLowerCase() === wanted || folder.id === team?.trim());
            })
            .map((row) => {
              const dto = this.sources.toDto(row, viewer);
              return { id: dto.id, name: dto.name, kind: dto.kind, folder: dto.folder.name, status: dto.status, tables: dto.tables, audience: dto.audience.name };
            }),
        };
      },
      describe: async ({ source: ref, table }) => {
        const { source, viewer } = await find(ref);
        const described = this.sources.describe(source, await describeAs(source, viewer));
        const note = 'Masked columns come back masked, and can only be selected as they are, in the outer SELECT list.';
        if (!table) {
          return {
            source: source.name,
            audience: described.audience.name,
            tables: described.tables.map((t) => ({
              name: t.schema === source.schemas[0] ? t.name : `${t.schema}.${t.name}`,
              rows: t.rows,
              columns: t.columns.map((c) => (c.access === 'masked' ? `${c.name} (masked)` : c.name)),
            })),
            note,
          };
        }
        const wanted = table.trim().toLowerCase();
        const found = described.tables.find((t) => t.name.toLowerCase() === wanted || `${t.schema}.${t.name}`.toLowerCase() === wanted);
        if (!found) throw notFound(`No table ${table} in ${source.name} that you can see. Use describe_source without a table to list them.`);
        return { source: source.name, audience: described.audience.name, table: found, note };
      },
      query: async ({ source: ref, sql, maxRows }) => {
        const { source, viewer } = await find(ref);
        const audience = this.sources.audienceOf(source, viewer);
        const runId = actor.run?.id;
        // A run's query records the levels the runner is sent, before it is sent.
        const result = await this.sources.run(
          source,
          audience,
          sql,
          maxRows ?? DEFAULT_MAX_ROWS,
          runId ? (tables) => this.uses.recordCall(runId, { sourceId: source.id, audienceId: audience?.id ?? null, levels: levelsOf(tables) }) : undefined,
        );
        return {
          ...result,
          ...(result.truncated ? { note: `Only the first ${result.rowCount} rows came back. Add a LIMIT, a WHERE, or aggregate.` } : {}),
        };
      },
    };
  }
}
