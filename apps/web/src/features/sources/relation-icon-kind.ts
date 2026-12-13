/** The runner reports ordinary and partitioned tables as "table". */
export function relationIconKind(kind?: string | null): "table" | "view" | "materialized" | "foreign" {
  switch (kind?.trim().toLowerCase()) {
    case "view":
      return "view";
    case "materialized_view":
      return "materialized";
    case "foreign_table":
      return "foreign";
    default:
      return "table";
  }
}
