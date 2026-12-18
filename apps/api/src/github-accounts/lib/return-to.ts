// Where the browser comes back to after GitHub (contracts/github-accounts.md, "REST (product API)"):
// a path of the web app, never another site. Framework-free.

export const RETURN_TO_MAX = 2000;

/**
 * Whether `returnTo` is a web app path a sign-in may come back to: it starts with `/w/`, has no
 * `//`, no scheme, no backslash and no control character, at most 2,000 characters.
 */
export function isReturnTo(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > RETURN_TO_MAX) return false;
  if (!value.startsWith('/w/')) return false;
  if (value.includes('//') || value.includes('\\')) return false;
  if (/[\u0000-\u001f\u007f]/.test(value)) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return false;
  return true;
}

/** The web address to send the browser to: `<WEB_URL><returnTo>` with `params` added to its query. */
export function backTo(webUrl: string, returnTo: string, params: Record<string, string>): string {
  const base = webUrl.replace(/\/+$/, '');
  const url = new URL(`${base}${returnTo}`);
  // The web app's own address with the parameters dropped first, so a second return doesn't stack them.
  url.searchParams.delete('github_account');
  url.searchParams.delete('code');
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  return url.toString();
}
