/*
 * The address part of the message box on Home and on a team folder's page: `?ask=1` focuses it when
 * the page opens (the side panel's "+ New" opens Home that way). Plain TypeScript.
 */

export interface AskSearch {
  ask?: boolean;
}

/** `?ask=1` (or `true`) focuses the message box; anything else leaves it out. */
export function validateAskSearch(search: Record<string, unknown>): AskSearch {
  const value = search.ask;
  return value === 1 || value === "1" || value === true || value === "true" ? { ask: true } : {};
}
