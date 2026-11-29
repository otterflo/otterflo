// The name rules' proposal for a column (contracts/data-sources.md, "Column rules" and "Name
// rules"): hidden for secrets, masked for personal data, none for the rest. Suggestions only:
// nothing applies them but an owner or admin, or the new-column policy they chose. Framework-free.
import { nameRule, type NameKind } from './name-rules.js';
import type { Mask } from './source-types.js';

export { words } from './name-rules.js';

export interface Suggestion {
  /** Team audiences' level: masked for personal data, hidden for secrets. */
  access: 'masked' | 'hidden';
  mask: Mask;
  /** The default audience never sees masked columns. */
  defaultAccess: 'hidden';
  kind: Exclude<NameKind, 'plain'>;
  reason: string;
}

/** A suggestion for a column of `table`, or null when its name would make it visible. */
export function suggest(column: string, table?: string): Suggestion | null {
  const rule = nameRule(column, table);
  if (rule.kind === 'plain') return null;
  return { access: rule.kind === 'secret' ? 'hidden' : 'masked', mask: rule.mask, defaultAccess: 'hidden', kind: rule.kind, reason: rule.reason ?? '' };
}
