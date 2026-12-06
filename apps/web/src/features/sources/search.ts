/** The source page's search (`/plugins/:sourceId?tab=masking&table=public.contacts`). Without `tab`: Overview, or Tables with a `table`. */
export type SourceTab = "overview" | "tables" | "masking" | "access";

/** What Masking opens with: an Inbox item's new columns (`notice`), or the recommended rules (`recommend`, from Connect). */
export interface MaskingSearch {
  /** A `new_columns` Inbox item: Masking lists its columns. */
  notice?: string;
  /** Open "Use recommended rules" once the rules load. */
  recommend?: boolean;
}

export interface SourceSearch extends MaskingSearch {
  tab?: SourceTab;
  /** `schema.table`. */
  table?: string;
}

export function validateSourceSearch(search: Record<string, unknown>): SourceSearch {
  const tab = search.tab === "overview" || search.tab === "tables" || search.tab === "masking" || search.tab === "access" ? search.tab : undefined;
  return {
    tab,
    table: typeof search.table === "string" && search.table ? search.table : undefined,
    notice: typeof search.notice === "string" && /^[0-9a-f-]{32,36}$/i.test(search.notice) ? search.notice : undefined,
    recommend: search.recommend === true || search.recommend === "true" || search.recommend === 1 ? true : undefined,
  };
}
