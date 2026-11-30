/** A key, as the table shows one it can't preview. */
export const KEY_PLACEHOLDER = "ofk_…";

/** A key's first characters for the table, as on the board: "ofk_7Hq2…". The API keeps the first ten. */
export function keyPreview(start: string | null | undefined): string {
  if (!start) return KEY_PLACEHOLDER;
  return `${start.slice(0, 8)}…`;
}
