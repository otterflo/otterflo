import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import { audienceFor } from '../../sources/lib/rules.js';
import type { Audience, SourceCatalog, SourceRules } from '../../sources/lib/source-types.js';
import { primaryRole } from '../../workspaces/services/workspace-access.service.js';
import {
  audienceKey,
  type LevelSet,
  levelsFor,
  personUses,
  type SeenLevels,
  type SourceFacts,
  type SourceReader,
  type SourceUse,
  sourceReaderFor,
  usesOfKeys,
  useWith,
  visibleKeys,
} from '../lib/source-uses.js';

/** A person in a workspace as the source rule needs them: owner or admin, and General and their teams. */
interface Person {
  manager: boolean;
  teamIds: Set<string>;
}

/** Where a source tool's step looked: one source as its person's audience, or every source they could query. */
export interface StepSources {
  uses: SourceUse[];
  /** The source couldn't be told from the input: `uses` is every source the person can query. */
  all: boolean;
  /** The folder of the one source the step names, when it could be told. */
  rootId: string | null;
}

/**
 * Data sources in shared chats (contracts/chat-sharing.md, "Hidden parts"): what a person's
 * audience is on each source, the uses a source tool's step recorded, and the audiences and
 * levels a run's calls actually ran with (`run_source_calls`). Every look's levels are kept as a
 * level set (`source_level_sets`), so readers are compared with what was seen, not with today's
 * rules for that audience. Raw SQL on `sources`, so sharing needs no import of the sources module.
 */
@Injectable()
export class SourceUsesService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** The workspace's sources: names, folders, audiences, catalogs and rules as they are now, with their recorded level sets. */
  async sources(workspaceId: string): Promise<SourceFacts[]> {
    if (!isUuid(workspaceId)) return [];
    const rows: Array<{
      id: string;
      name: string;
      team_id: string;
      audiences: Audience[] | null;
      rules: SourceRules | null;
      catalog: SourceCatalog | null;
    }> = await this.dataSource.query(
      `SELECT "id", "name", "team_id", "audiences", "rules", "catalog" FROM "sources" WHERE "workspace_id" = $1 ORDER BY lower("name"), "id"`,
      [workspaceId],
    );
    if (!rows.length) return [];
    const sets: Array<{ id: string; source_id: string; audience_key: string; levels: SeenLevels }> = await this.dataSource.query(
      `SELECT "id", "source_id", "audience_key", "levels" FROM "source_level_sets" WHERE "source_id" = ANY($1::uuid[])`,
      [rows.map((row) => row.id)],
    );
    const bySource = new Map<string, Map<string, LevelSet>>();
    for (const set of sets) {
      const of = bySource.get(set.source_id) ?? new Map<string, LevelSet>();
      of.set(set.id, { audienceKey: set.audience_key, levels: set.levels ?? {} });
      bySource.set(set.source_id, of);
    }
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      teamId: row.team_id,
      audiences: row.audiences ?? [],
      rules: row.rules ?? {},
      catalog: row.catalog,
      levelSets: bySource.get(row.id) ?? new Map(),
    }));
  }

  /** Keeps the levels of looks worked out now, so they read back as recorded. */
  async remember(uses: readonly SourceUse[]): Promise<void> {
    const fresh = uses.filter((use) => use.levels);
    if (!fresh.length) return;
    await this.dataSource.query(
      `INSERT INTO "source_level_sets" ("id", "source_id", "audience_key", "levels")
       SELECT * FROM unnest($1::text[], $2::uuid[], $3::text[], $4::jsonb[])
       ON CONFLICT ("id") DO NOTHING`,
      [
        fresh.map((use) => use.levelsId),
        fresh.map((use) => use.sourceId),
        fresh.map((use) => audienceKey(use.audienceId)),
        fresh.map((use) => JSON.stringify(use.levels)),
      ],
    );
  }

  /** A member of the workspace: whether they manage it, and General and their teams. Null when they aren't a member. */
  private async person(workspaceId: string, userId: string | null): Promise<Person | null> {
    if (!isUuid(workspaceId) || !userId || !isUuid(userId)) return null;
    const members: Array<{ role: string }> = await this.dataSource.query(
      `SELECT "role" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`,
      [workspaceId, userId],
    );
    if (!members.length) return null;
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT t."id" FROM "teams" t
       WHERE t."workspace_id" = $1
         AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = $2))`,
      [workspaceId, userId],
    );
    return { manager: primaryRole(members[0]!.role) !== 'member', teamIds: new Set(rows.map((row) => row.id)) };
  }

  /** One reader's view of the workspace's sources, as their teams and the rules are now. */
  async reader(workspaceId: string, userId: string, sources?: readonly SourceFacts[]): Promise<SourceReader> {
    const [all, person] = await Promise.all([sources ? Promise.resolve(sources) : this.sources(workspaceId), this.person(workspaceId, userId)]);
    return sourceReaderFor(all, person?.teamIds ?? null);
  }

  /** Every source a person can query now, as their audience now, with its levels now. */
  async personUses(workspaceId: string, userId: string | null, sources?: readonly SourceFacts[]): Promise<SourceUse[]> {
    const [all, person] = await Promise.all([sources ? Promise.resolve(sources) : this.sources(workspaceId), this.person(workspaceId, userId)]);
    return personUses(all, person);
  }

  /** The same, recorded: for a step stored now that counts as every source its person can query. */
  async recordedPersonUses(workspaceId: string, userId: string | null): Promise<SourceUse[]> {
    const uses = await this.personUses(workspaceId, userId);
    await this.remember(uses);
    return uses;
  }

  /** The `<sourceId>:<audience>:<levelsId>` keys a reader may be shown, for search's SQL. */
  async visibleKeys(workspaceId: string, userId: string): Promise<string[]> {
    const sources = await this.sources(workspaceId);
    if (!sources.length) return [];
    return visibleKeys(sources, await this.reader(workspaceId, userId, sources));
  }

  /**
   * Where a `query_source` or `describe_source` call looks: the source its input names (by id, or
   * by name in any case), among those its person can query now, as their audience now, with its
   * levels now (recorded). When the input doesn't name one of them (no input, cut, no `source`, no
   * match), every source they can query, as their audience.
   */
  async forStep(run: { workspaceId: string; startedBy: string }, input: unknown, roots: ReadonlyMap<string, string>): Promise<StepSources> {
    const found = await this.lookFor(run, input, roots);
    await this.remember(found.uses);
    return found;
  }

  private async lookFor(run: { workspaceId: string; startedBy: string }, input: unknown, roots: ReadonlyMap<string, string>): Promise<StepSources> {
    const [sources, person] = await Promise.all([this.sources(run.workspaceId), this.person(run.workspaceId, run.startedBy)]);
    const reachable = person ? sources.filter((source) => person.manager || person.teamIds.has(source.teamId)) : [];
    const everything: StepSources = { uses: personUses(sources, person), all: true, rootId: null };
    if (!person || !input || typeof input !== 'object' || Array.isArray(input)) return everything;
    const args = input as Record<string, unknown>;
    if (args.inputTruncated === true || typeof args.source !== 'string' || !args.source.trim()) return everything;
    const ref = args.source.trim();
    const source = reachable.find((row) => row.id === ref) ?? reachable.find((row) => row.name.toLowerCase() === ref.toLowerCase());
    const rootId = source ? roots.get(source.teamId) : undefined;
    if (!source || !rootId) return everything;
    const audienceId = audienceFor(source.audiences, person.teamIds)?.id ?? null;
    return { uses: [useWith(source.id, audienceId, levelsFor(source, audienceId))], all: false, rootId };
  }

  /**
   * Records what a run's call to a source tool runs as, with the levels it is given (for a query,
   * the very levels sent to the runner), before it runs.
   */
  async recordCall(runId: string, use: { sourceId: string; audienceId: string | null; levels: SeenLevels }): Promise<void> {
    const look = useWith(use.sourceId, use.audienceId, use.levels);
    await this.remember([look]);
    await this.dataSource.query(
      `INSERT INTO "run_source_calls" ("run_id", "source_id", "audience_key", "levels_id") VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [runId, look.sourceId, audienceKey(look.audienceId), look.levelsId],
    );
  }

  /** What a run's calls to the source tools ran as, and with which levels. */
  async calls(runId: string): Promise<SourceUse[]> {
    if (!isUuid(runId)) return [];
    const rows: Array<{ key: string }> = await this.dataSource.query(
      `SELECT "source_id"::text || ':' || "audience_key" || ':' || "levels_id" AS "key" FROM "run_source_calls" WHERE "run_id" = $1 ORDER BY "created_at", "source_id", "audience_key", "levels_id"`,
      [runId],
    );
    return usesOfKeys(rows.map((row) => row.key));
  }

  /** What the calls of several runs ran as, by run. */
  async callsOfRuns(runIds: readonly string[]): Promise<Map<string, SourceUse[]>> {
    const ids = runIds.filter(isUuid);
    if (!ids.length) return new Map();
    const rows: Array<{ run_id: string; key: string }> = await this.dataSource.query(
      `SELECT "run_id", "source_id"::text || ':' || "audience_key" || ':' || "levels_id" AS "key" FROM "run_source_calls" WHERE "run_id" = ANY($1::uuid[]) ORDER BY "created_at"`,
      [ids],
    );
    const byRun = new Map<string, string[]>();
    for (const row of rows) byRun.set(row.run_id, [...(byRun.get(row.run_id) ?? []), row.key]);
    return new Map([...byRun].map(([runId, keys]) => [runId, usesOfKeys(keys)]));
  }
}
