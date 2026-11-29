// A `new_columns` Inbox item's columns (contracts/data-sources.md, "New columns"). Framework-free.
import type { NameKind } from './name-rules.js';
import type { Mask } from './source-types.js';

/** A new column, with what it got when it was found. */
export interface NoticeColumn {
  schema: string;
  table: string;
  column: string;
  type: string;
  /** Counted once: everyone sees it (`visible`), no one (`hidden`), or in between (`masked`). */
  level: 'visible' | 'masked' | 'hidden';
  kind: NameKind;
  reason: string | null;
  mask: Mask;
}

/** At most this many columns are kept on an item. */
export const NOTICE_COLUMNS = 1_000;
