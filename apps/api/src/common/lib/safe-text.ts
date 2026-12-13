// Text that Postgres stores: `text` and `jsonb` refuse U+0000, and `jsonb` refuses a lone UTF-16
// surrogate (half an emoji, as `"…".slice()` can leave). One such string in a run event used to
// stop event storage for every run, so everything an agent, a person or a sandbox wrote goes
// through here before it is stored. The rule is @otterflo/policy's (packages/policy), which the
// built-in agent applies too. Framework-free.
import { clipText, safeText } from '@otterflo/policy';

export { clipText, safeText };

/** Every string in a JSON-like value (keys included) made safe, for a `jsonb` column. */
export function safeJson<T>(value: T): T {
  if (typeof value === 'string') return safeText(value) as T;
  if (Array.isArray(value)) return value.map((item) => safeJson(item)) as T;
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [safeText(key), safeJson(item)])) as T;
  }
  return value;
}
