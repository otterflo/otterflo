import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { linksFrom, type WorkspaceLinksSource } from '../../common/lib/app-links.js';
import { notFound } from '../../common/lib/errors.js';
import { safeJson } from '../../common/lib/safe-text.js';
import { answerKey, DESCRIBE_TOOL, describeAnswer, QUERY_TOOL, queryAnswer, type StepAnswer } from '../../runs/lib/source-answers.js';
import { audienceKey, levelsFor, levelsOf, type SeenLevels, useWith } from '../../sharing/lib/source-uses.js';
import { SourceUsesService } from '../../sharing/services/source-uses.service.js';
import type { Source } from '../entities/source.entity.js';
import type { SourceToolset } from '../lib/source-tools.js';
import { DEFAULT_MAX_ROWS, type SourceScope, SourcesService, type Viewer } from './sources.service.js';

/**
 * The MCP tools' work, for one caller: a key's owner, or a run's person. A task run reaches the
 * sources in its task's team folder only, as its file tools reach that folder only. A run's
 * describe and query record the audience they run as first, for its chat's hidden parts
 * (contracts/chat-sharing.md): if that fails, so does the call. A chat run's describe and query
 * then record what they return (`run_source_answers`), so the chat can show it with the step.
 */
@Injectable()
export class SourceToolsService {
  private readonly logger = new Logger(SourceToolsService.name);

  constructor(
    private readonly sources: SourcesService,
    private readonly uses: SourceUsesService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /**
   * Keeps what a chat run's call returned to the agent, with the audience and levels it ran as,
   * until the run's step for the call takes it into the run's events (contracts/agent-runs.md,
   * "Events"). Task runs and API keys keep nothing. A failure costs the chat the answer, never the
   * agent its result.
   */
  private async keepAnswer(
    actor: Actor,
    tool: typeof QUERY_TOOL | typeof DESCRIBE_TOOL,
    input: Record<string, unknown>,
    look: { sourceId: string; audienceId: string | null; levels: SeenLevels },
    answer: () => StepAnswer,
  ): Promise<void> {
    const run = actor.run?.record;
    if (!actor.run || !run || run.id !== actor.run.id || run.kind !== 'chat' || !run.chatId) return;
    const key = answerKey(tool, input);
    if (!key) return;
    try {
      const use = useWith(look.sourceId, look.audienceId, look.levels);
      await this.dataSource.query(
        `INSERT INTO "run_source_answers" ("run_id", "tool", "call_key", "source_id", "audience_key", "levels_id", "answer") VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [run.id, tool, key, use.sourceId, audienceKey(use.audienceId), use.levelsId, JSON.stringify(safeJson(answer()))],
      );
    } catch (error) {
      this.logger.warn(`Run ${run.id}: the answer of ${tool} could not be kept for its chat: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** `links`: each source's and table's page in the app (`url`), so an agent can link the ones it names. */
  for(actor: Actor, scope: () => Promise<SourceScope | null>, links?: WorkspaceLinksSource): SourceToolset {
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
      const levels = levelsFor(source, audienceId);
      if (actor.run) await this.uses.recordCall(actor.run.id, { sourceId: source.id, audienceId, levels });
      return { audience, levels };
    };
    return {
      list: async ({ team }) => {
        const [{ viewer, sources }, appLinks] = await Promise.all([reach(), linksFrom(links)]);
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
              return {
                id: dto.id,
                name: dto.name,
                kind: dto.kind,
                folder: dto.folder.name,
                status: dto.status,
                tables: dto.tables,
                audience: dto.audience.name,
                ...(appLinks ? { url: appLinks.database(dto) } : {}),
              };
            }),
        };
      },
      describe: async ({ source: ref, table }) => {
        const { source, viewer } = await find(ref);
        const { audience, levels } = await describeAs(source, viewer);
        const described = this.sources.describe(source, audience);
        const appLinks = await linksFrom(links);
        /** A table's page in the app: `public.contacts` open in Files. */
        const tableUrl = (t: { schema: string; name: string }) => (appLinks ? { url: appLinks.table(source, `${t.schema}.${t.name}`) } : {});
        const note = 'Masked columns come back masked, and can only be selected as they are, in the outer SELECT list.';
        const keep = (tables: typeof described.tables) =>
          this.keepAnswer(actor, DESCRIBE_TOOL, { source: ref, ...(table !== undefined ? { table } : {}) }, { sourceId: source.id, audienceId: audience?.id ?? null, levels }, () =>
            describeAnswer({ id: source.id, name: source.name }, described.audience, table ?? null, tables, source.schemas[0]),
          );
        if (!table) {
          await keep(described.tables);
          return {
            source: source.name,
            audience: described.audience.name,
            ...(appLinks ? { url: appLinks.database(source) } : {}),
            tables: described.tables.map((t) => ({
              name: t.schema === source.schemas[0] ? t.name : `${t.schema}.${t.name}`,
              rows: t.rows,
              columns: t.columns.map((c) => (c.access === 'masked' ? `${c.name} (masked)` : c.name)),
              ...tableUrl(t),
            })),
            note,
          };
        }
        const wanted = table.trim().toLowerCase();
        const shown = described.tables.find((t) => t.name.toLowerCase() === wanted || `${t.schema}.${t.name}`.toLowerCase() === wanted);
        if (!shown) throw notFound(`No table ${table} in ${source.name} that you can see. Use describe_source without a table to list them.`);
        await keep([shown]);
        return { source: source.name, audience: described.audience.name, table: { ...shown, ...tableUrl(shown) }, note };
      },
      query: async ({ source: ref, sql, maxRows }) => {
        const { source, viewer } = await find(ref);
        const audience = this.sources.audienceOf(source, viewer);
        const runId = actor.run?.id;
        // A run's query records the levels the runner is sent, before it is sent.
        const sent: { levels: SeenLevels | null } = { levels: null };
        const result = await this.sources.run(
          source,
          audience,
          sql,
          maxRows ?? DEFAULT_MAX_ROWS,
          runId
            ? (tables) => {
                sent.levels = levelsOf(tables);
                return this.uses.recordCall(runId, { sourceId: source.id, audienceId: audience?.id ?? null, levels: sent.levels });
              }
            : undefined,
        );
        // What it returns, as the levels it ran with masked it, for the chat.
        const levels = sent.levels;
        if (levels) {
          await this.keepAnswer(actor, QUERY_TOOL, { source: ref, sql }, { sourceId: source.id, audienceId: audience?.id ?? null, levels }, () =>
            queryAnswer({ id: source.id, name: source.name }, sql, result),
          );
        }
        return {
          ...result,
          ...(result.truncated ? { note: `Only the first ${result.rowCount} rows came back. Add a LIMIT, a WHERE, or aggregate.` } : {}),
        };
      },
    };
  }
}
