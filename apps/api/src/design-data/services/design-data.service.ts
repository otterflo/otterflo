import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Binding, BindingRefresh } from '@otterflo/design';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { DesignFilesService, httpError } from '../../design/services/design-files.service.js';
import { levelsIdOf, levelsOf } from '../../sharing/lib/source-uses.js';
import type { Source } from '../../sources/entities/source.entity.js';
import { audienceFor, columnAccess, strictestTables, type TableRules, tableRulesFor } from '../../sources/lib/rules.js';
import type { Audience } from '../../sources/lib/source-types.js';
import { SourcesService, type Viewer } from '../../sources/services/sources.service.js';
import type { BindingAudiencesDto, BindingResultDto, DesignDataDto, DesignDataRequestDto } from '../dto/design-data.dto.js';
import { MAX_BINDINGS_PER_CALL } from '../dto/design-data.dto.js';
import { namedColumns } from '../lib/binding-columns.js';
import { refusalOf } from '../lib/binding-status.js';
import { resultKey } from '../lib/result-cache.js';
import { BindingCacheService, type CachedResult } from './binding-cache.service.js';

/** Rows a binding answers at most (contracts/design.md, "Live data"). */
export const MAX_BINDING_ROWS = 200;
/** Queries one call runs at once. */
const AT_ONCE = 4;

/** Whose eyes a resolve sees through. */
interface Looker {
  viewer: Viewer;
  /** The sources they can query, by id. */
  sources: Map<string, Source>;
}

interface Member {
  userId: string;
  role: string;
  teamIds: Set<string>;
}

export interface ResolveOptions {
  /** The bindings to resolve; every one when left out. */
  ids?: string[];
  refresh?: boolean;
  /** A member to preview as: owners and admins only. */
  viewAs?: string | null;
  /** Whether to work out `audiences` (the export doesn't need them). */
  audiences?: boolean;
}

const isUserId = (value: string) => /^[A-Za-z0-9_-]{1,200}$/.test(value);

async function inBatches<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < items.length; i = next++) out[i] = await work(items[i]!);
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker));
  return out;
}

/**
 * Live data for designs (contracts/design.md, "Live data"): each binding's query runs with the
 * caller as the asker, through the data sources' own path (SourcesService.run: the column check,
 * masks and audiences, in a runner). Never the rules of whoever made the design.
 */
@Injectable()
export class DesignDataService {
  constructor(
    private readonly sources: SourcesService,
    private readonly cache: BindingCacheService,
    private readonly designs: DesignFilesService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /** `POST /v1/workspaces/:id/designs/:nodeId/data`. */
  async data(actor: Actor, workspaceId: string, designNodeId: string, input: DesignDataRequestDto): Promise<DesignDataDto> {
    const { files, design } = await this.designs.designForActor(actor, workspaceId, designNodeId);
    const manifest = await files
      .list(design)
      .then((listing) => files.readManifest(listing))
      .then((read) => read.manifest, httpError);
    return this.resolve(actor, workspaceId, designNodeId, manifest.bindings, {
      ids: input.bindings,
      refresh: input.refresh,
      viewAs: input.viewAs ?? null,
      audiences: true,
    });
  }

  /**
   * Results of a design's bindings for the caller (or, previewing, for `viewAs` limited to the
   * caller). The design's visibility is the caller's to check first: this only runs queries.
   */
  async resolve(actor: Actor, workspaceId: string, designNodeId: string, bindings: Readonly<Record<string, Binding>>, options: ResolveOptions = {}): Promise<DesignDataDto> {
    const ids = [...new Set(options.ids ?? Object.keys(bindings))];
    if (ids.length > MAX_BINDINGS_PER_CALL) throw invalid(`Ask for at most ${MAX_BINDINGS_PER_CALL} bindings at once.`);
    const caller = await this.looker(actor, workspaceId);
    const target = options.viewAs ? await this.previewing(caller, workspaceId, options.viewAs) : null;
    const results = await inBatches(ids, (id) => this.one(designNodeId, id, bindings[id], caller, target, options.refresh === true));
    const audiences = options.audiences ? await this.audiences(workspaceId, ids, bindings, caller, target) : [];
    return { results, audiences };
  }

  private async looker(actor: Actor, workspaceId: string): Promise<Looker> {
    const { viewer, sources } = await this.sources.forTools(actor, workspaceId, null);
    return { viewer, sources: new Map(sources.map((source) => [source.id, source])) };
  }

  /** The member `viewAs` names, as the sources see them. Owners and admins only. */
  private async previewing(caller: Looker, workspaceId: string, userId: string): Promise<Looker> {
    if (caller.viewer.role === 'member') throw forbidden('Only owners and admins can preview a design as someone else.');
    const missing = notFound('There is no such member in this workspace.');
    if (!isUserId(userId)) throw missing;
    const person = { userId, name: '', email: '', image: null, apiKey: null, activeWorkspaceId: workspaceId } satisfies Actor;
    return this.looker(person, workspaceId).catch(() => {
      throw missing;
    });
  }

  /** One binding's result. Its query never runs for a source the caller (and the previewed person) can't query. */
  private async one(designNodeId: string, id: string, binding: Binding | undefined, caller: Looker, target: Looker | null, refresh: boolean): Promise<BindingResultDto> {
    const empty = { id, columns: [], rows: [], refreshedAt: null, ms: 0 };
    if (!binding) return { ...empty, status: 'error', error: `This design has no binding ${id}.` };
    const source = caller.sources.get(binding.source);
    if (!source || (target && !target.sources.has(binding.source))) {
      // Owners and admins can query every source: one they can't find is gone.
      const gone = !source && caller.viewer.role !== 'member';
      return gone ? { ...empty, status: 'error', error: "This binding's data source was deleted." } : { ...empty, status: 'hidden' };
    }
    const mine = this.sources.audienceOf(source, caller.viewer);
    // Previewing, the query runs as the other person's audience (their database role), held to the stricter levels.
    const runAs = target ? this.sources.audienceOf(source, target.viewer) : mine;
    const keyFor = (tables: TableRules[]) => resultKey(source.id, binding.sql, MAX_BINDING_ROWS, levelsIdOf(source.id, runAs?.id ?? null, levelsOf(tables)));
    const own = tableRulesFor(source.catalog, source.rules, runAs?.id ?? null);
    const cacheKey = keyFor(target ? strictestTables(own, tableRulesFor(source.catalog, source.rules, mine?.id ?? null)) : own);
    const queryable = source.status === 'ready' || source.status === 'warning';
    const levelsId = cacheKey.slice(cacheKey.lastIndexOf(':') + 1);

    if (queryable) {
      const fresh = refresh && (await this.cache.mayRefresh(designNodeId, id, levelsId));
      const cached = fresh ? null : await this.cache.get(cacheKey);
      if (cached) return this.checked(id, binding, cached);
    }
    let sentKey = cacheKey;
    try {
      const answer = await this.sources.run(
        source,
        runAs,
        binding.sql,
        MAX_BINDING_ROWS,
        async (tables) => {
          // The levels the runner is sent are what the result is cached under.
          sentKey = keyFor(tables);
        },
        target ? { audience: mine } : undefined,
      );
      const columns = answer.columns.map((column) => ({ name: column.name ?? '?column?', access: column.masked ? ('masked' as const) : ('visible' as const) }));
      const rows = answer.rows.slice(0, MAX_BINDING_ROWS).map((row) => Object.fromEntries(columns.map((column, index) => [column.name, row[index] ?? null])));
      const result: CachedResult = {
        status: columns.some((column) => column.access === 'masked') ? 'masked' : 'ok',
        columns,
        rows,
        refreshedAt: new Date().toISOString(),
        ms: answer.elapsedMs,
      };
      await this.cache.set(sentKey, result, (binding.refresh ?? 'manual') as BindingRefresh);
      return this.checked(id, binding, result);
    } catch (error) {
      const refused = refusalOf(error, source.catalog);
      return refused.status === 'hidden' ? { ...empty, status: 'hidden' } : { ...empty, status: 'error', error: refused.error };
    }
  }

  /** A result, as an error when it lacks a column the binding draws. */
  private checked(id: string, binding: Binding, result: CachedResult): BindingResultDto {
    const names = new Set(result.columns.map((column) => column.name));
    const lacking = [binding.fields.value, binding.fields.label].filter((field): field is string => !!field && !names.has(field));
    if (lacking.length) {
      return {
        id,
        status: 'error',
        columns: [],
        rows: [],
        refreshedAt: result.refreshedAt,
        ms: result.ms,
        error: `The query returns no column ${lacking.join(' or ')}. It returns ${[...names].join(', ') || 'no columns'}.`,
      };
    }
    return { id, ...result };
  }

  // --- who sees values -----------------------------------------------------------------------

  private async members(workspaceId: string): Promise<Member[]> {
    const rows: Array<{ user_id: string; role: string; team_ids: string[] | null }> = await this.dataSource.query(
      `SELECT wm.user_id, wm.role,
              array_agg(t.id) FILTER (WHERE t.id IS NOT NULL) AS team_ids
       FROM workspace_members wm
       LEFT JOIN teams t ON t.workspace_id = wm.workspace_id
         AND (t.is_general OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = t.id AND tm.user_id = wm.user_id))
       WHERE wm.workspace_id = $1
       GROUP BY wm.user_id, wm.role`,
      [workspaceId],
    );
    return rows.map((row) => ({ userId: row.user_id, role: row.role, teamIds: new Set(row.team_ids ?? []) }));
  }

  /**
   * For each binding whose source the caller can query: the source's audiences (most permissive
   * first, then the default one), how many members each has among those who can query the source,
   * and how each sees the columns the query names.
   */
  private async audiences(workspaceId: string, ids: string[], bindings: Readonly<Record<string, Binding>>, caller: Looker, target: Looker | null): Promise<BindingAudiencesDto[]> {
    const wanted = ids.filter((id) => bindings[id] && caller.sources.has(bindings[id]!.source));
    if (!wanted.length) return [];
    const members = await this.members(workspaceId);
    return wanted.map((id) => {
      const binding = bindings[id]!;
      const source = caller.sources.get(binding.source)!;
      const named = namedColumns(binding.sql, source.catalog);
      const canQuery = members.filter((member) => member.role !== 'member' || member.teamIds.has(source.teamId));
      const counts = new Map<string | null, number>();
      for (const member of canQuery) {
        const audience = audienceFor(source.audiences, member.teamIds)?.id ?? null;
        counts.set(audience, (counts.get(audience) ?? 0) + 1);
      }
      const mine = this.sources.audienceOf(source, caller.viewer)?.id ?? null;
      const theirs = target ? (this.sources.audienceOf(source, target.viewer)?.id ?? null) : undefined;
      const all: Array<Pick<Audience, 'name'> & { id: string | null }> = [...source.audiences, { id: null, name: 'Default' }];
      return {
        binding: id,
        source: { id: source.id, name: source.name },
        audiences: all.map((audience) => {
          const columns = named.map((column) => ({
            table: column.table,
            name: column.column,
            access: columnAccess(source.rules, audience.id, column.schema, column.table, column.column).access,
          }));
          const access = columns.some((c) => c.access === 'hidden') ? 'hidden' : columns.some((c) => c.access === 'masked') ? 'masked' : 'visible';
          return {
            id: audience.id,
            name: audience.name,
            members: counts.get(audience.id) ?? 0,
            access,
            columns,
            yours: audience.id === mine,
            previewing: theirs !== undefined && audience.id === theirs,
          };
        }),
      };
    });
  }
}
