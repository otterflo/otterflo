// Whether a change of a database can show anyone, and so their agents, more
// (contracts/data-sources.md, "With an API key"). Framework-free.
import { looserLevel } from '../../auth/lib/looser.js';
import { nameRule } from './name-rules.js';
import { ruleOf } from './recommended.js';
import { columnAccess } from './rules.js';
import type { Audience, SourceRules } from './source-types.js';

/** Whether new rules show any column more than the rules before: a weaker level for anyone, or another mask. */
export function looserRules(before: SourceRules, after: SourceRules, audiences: readonly Audience[]): boolean {
  const everyone = [null, ...audiences.map((audience) => audience.id)];
  return Object.entries(after).some(([schema, tables]) =>
    Object.entries(tables).some(([table, columns]) =>
      Object.keys(columns).some(
        (column) =>
          looserMask(before, after, { schema, table, column }) ||
          everyone.some((id) => looserLevel(columnAccess(before, id, schema, table, column).access, columnAccess(after, id, schema, table, column).access)),
      ),
    ),
  );
}

/**
 * Whether a column's mask can show more than the one it had. `full` shows nothing, so it never
 * does; of the others, which shows more depends on the value, so one in place of another counts. A
 * column nobody gave a mask may take the one its name suggests, as bulk rules give it, while nobody
 * sees it masked.
 */
function looserMask(before: SourceRules, after: SourceRules, at: { schema: string; table: string; column: string }): boolean {
  const had = ruleOf(before, at);
  const mask = ruleOf(after, at)?.mask ?? 'full';
  if (mask === 'full' || mask === (had?.mask ?? 'full')) return false;
  const seenMasked = Object.values(had?.audiences ?? {}).includes('masked');
  return had?.mask !== undefined || seenMasked || mask !== nameRule(at.column, at.table).mask;
}

/** The settings that show no one more: new columns hidden until reviewed, and database roles beside the column check. */
const STRICTER: Record<string, unknown> = { newColumns: 'hidden', enforcement: 'database' };

/**
 * Whether a change of a database's settings can show anyone more: `change` holds the settings that
 * get another value. A name and the stricter settings above can't. Anything else can: another folder
 * is other people, and another server, runner, schema or role is other data under the rules made for
 * this one.
 */
export function looserSettings(change: object): boolean {
  return Object.entries(change).some(([setting, value]) => setting !== 'name' && STRICTER[setting] !== value);
}
