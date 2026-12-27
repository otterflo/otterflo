import { Injectable } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import { requireSignedIn } from '../../auth/lib/looser.js';
import { conflict, invalid, notFound } from '../../common/lib/errors.js';
import type { BulkRulesDto, RecommendedRulesDto, SearchColumnsQueryDto } from '../dto/sources.dto.js';
import type { Source } from '../entities/source.entity.js';
import { keyOf, planBulk, planRecommended, type RuleEntry, ruleOf, summarize, withRule } from '../lib/recommended.js';
import type { Level, SourceRules } from '../lib/source-types.js';
import { suggest } from '../lib/suggestions.js';
import { SourceNoticesService } from './source-notices.service.js';
import { SourcesService } from './sources.service.js';

/** The most columns a search lists. */
const SEARCH_LIMIT = 500;

const entryOf = (input: { default?: Level; audiences?: Record<string, Level>; mask?: RuleEntry['mask'] }): RuleEntry => ({
  ...(input.default !== undefined ? { default: input.default as 'visible' | 'hidden' } : {}),
  ...(input.audiences ? { audiences: { ...input.audiences } } : {}),
  ...(input.mask !== undefined ? { mask: input.mask } : {}),
});

/**
 * Rules for many columns at once (contracts/data-sources.md, "Recommended rules", "Bulk rules"
 * and "Column search"): by column name after a dry run, a level per audience for a whole table
 * or schema, and a search across every table. Owners and admins only; every change is made under
 * the source's lock, from the rules as they are then.
 */
@Injectable()
export class SourceRulesService {
  constructor(
    private readonly sources: SourcesService,
    private readonly notices: SourceNoticesService,
  ) {}

  async recommended(actor: Actor, sourceId: string, input: RecommendedRulesDto) {
    const { source } = await this.sources.managed(actor, sourceId);
    // They show columns that had no rule, or that someone hid.
    if (!input.dryRun) requireSignedIn(actor);
    this.checkScope(source, input.schema, input.table);
    const overrides = new Map<string, RuleEntry>();
    for (const entry of input.overrides ?? []) {
      const problem = this.sources.entryProblem(source, entry);
      if (problem) throw invalid(problem);
      overrides.set(keyOf(entry.schema, entry.table, entry.column), entryOf(entry));
    }
    const plan = (row: Source) => {
      const planned = planRecommended(row.catalog, row.rules, row.audiences, { ...this.scopeOf(input), replace: input.replace ?? false, overrides });
      const setting = new Set(planned.map((item) => keyOf(item.schema, item.table, item.column.name)));
      const stray = [...overrides.keys()].find((key) => !setting.has(key));
      if (stray) {
        throw invalid(
          `${stray.split('\u0000').join('.')} isn't one of the columns this sets${input.replace ? '' : ': it has a rule already. Send replace: true, or change it with PATCH …/rules'}.`,
        );
      }
      return planned;
    };
    if (input.dryRun) {
      const planned = plan(source);
      return { dryRun: true, ...summarize(planned, source.audiences), rules: null };
    }
    let summary: ReturnType<typeof summarize> | null = null;
    const saved = await this.sources.changeRules(actor, source.id, (row) => {
      const planned = plan(row);
      summary = summarize(planned, row.audiences);
      const rules: SourceRules = structuredClone(row.rules);
      for (const item of planned) withRule(rules, { schema: item.schema, table: item.table, column: item.column.name }, item.rule);
      return rules;
    });
    return { dryRun: false, ...summary!, rules: this.sources.rulesView(saved) };
  }

  async bulk(actor: Actor, sourceId: string, input: BulkRulesDto) {
    const { source } = await this.sources.managed(actor, sourceId);
    this.checkScope(source, input.schema, input.table);
    if (input.default === undefined && input.audiences === undefined && input.mask === undefined) {
      throw invalid('Send a level for the default audience (default), levels by audience (audiences) or a mask.');
    }
    const problem = this.sources.levelsProblem(source, input);
    if (problem) throw invalid(problem);
    const change = { ...entryOf(input), includeSecrets: input.includeSecrets ?? false };
    const scope = { schema: input.schema, ...(input.table !== undefined ? { table: input.table } : {}) };
    const answer = (result: ReturnType<typeof planBulk>) => ({
      columns: result.planned.length,
      skipped: result.skipped.map((at) => ({ schema: at.schema, table: at.table, column: at.column.name, type: at.column.type, reason: at.reason })),
    });
    if (input.dryRun) return { dryRun: true, ...answer(planBulk(source.catalog, source.rules, scope, change)), rules: null };
    let result: ReturnType<typeof planBulk> | null = null;
    const saved = await this.sources.changeRules(actor, source.id, (row) => {
      // The levels again, against the audiences as they are now.
      const late = this.sources.levelsProblem(row, input);
      if (late) throw invalid(late);
      result = planBulk(row.catalog, row.rules, scope, change);
      const rules: SourceRules = structuredClone(row.rules);
      for (const item of result.planned) withRule(rules, { schema: item.schema, table: item.table, column: item.column.name }, item.rule);
      return rules;
    });
    return { dryRun: false, ...answer(result!), rules: this.sources.rulesView(saved) };
  }

  async columns(actor: Actor, sourceId: string, query: SearchColumnsQueryDto) {
    const { source } = await this.sources.managed(actor, sourceId);
    const limit = Math.min(Math.max(query.limit ?? 100, 1), SEARCH_LIMIT);
    const needle = query.q?.toLowerCase();
    let only: Set<string> | null = null;
    if (query.notice) {
      const columns = await this.notices.columnsOf(source.id, query.notice);
      if (!columns) throw notFound('No such new-columns item for this source.');
      only = new Set(columns.map((column) => keyOf(column.schema, column.table, column.column)));
    }
    const found: Array<Record<string, unknown>> = [];
    let total = 0;
    for (const table of source.catalog?.tables ?? []) {
      if (query.schema !== undefined && table.schema !== query.schema) continue;
      if (query.table !== undefined && table.name !== query.table) continue;
      for (const column of table.columns) {
        if (needle && !column.name.toLowerCase().includes(needle)) continue;
        if (only && !only.has(keyOf(table.schema, table.name, column.name))) continue;
        total += 1;
        if (found.length >= limit) continue;
        const rule = ruleOf(source.rules, { schema: table.schema, table: table.name, column: column.name });
        found.push({
          schema: table.schema,
          table: table.name,
          tableKind: table.kind,
          column: column.name,
          type: column.type,
          default: rule?.default === 'visible' ? 'visible' : 'hidden',
          audiences: Object.fromEntries(source.audiences.map((audience) => [audience.id, rule?.audiences?.[audience.id] ?? 'hidden'])),
          mask: rule?.mask ?? 'full',
          set: rule !== undefined,
          suggestion: suggest(column.name, table.name),
        });
      }
    }
    return { columns: found, total, truncated: total > found.length };
  }

  private scopeOf(input: { schema?: string; table?: string }) {
    return { ...(input.schema !== undefined ? { schema: input.schema } : {}), ...(input.table !== undefined ? { table: input.table } : {}) };
  }

  /** A schema the source reads, and a table of it the introspection knows. */
  private checkScope(source: Source, schema: string | undefined, table: string | undefined): void {
    if (!source.catalog) throw conflict(`Test the connection of ${source.name} first: its rules are made from its tables.`);
    if (table !== undefined && schema === undefined) throw invalid('Name the schema of the table too.');
    if (schema !== undefined && !source.schemas.includes(schema)) throw invalid(`${source.name} doesn't read the schema ${schema}.`);
    if (table !== undefined && !source.catalog?.tables.some((t) => t.schema === schema && t.name === table)) {
      throw invalid(`The last introspection found no table ${schema}.${table}. Test the connection to read the schema again.`);
    }
  }
}
