/** `/settings/secrets?secret=<id>`: the secret open on the right (W117c). Kept apart so the route loads the page lazily. */
export function validateSecretsSearch(search: Record<string, unknown>): { secret?: string } {
  return { secret: typeof search.secret === "string" ? search.secret : undefined };
}
