/**
 * What an agent is told when a provider won't let an account do something (the connect service's `403 missing_capability`).
 * With permissions the connection was never given, connecting it again helps. Otherwise the provider refused this one thing,
 * a site or a file the person can't open there, and its own words say so: connecting again would change nothing.
 */
export function refusedText(provider: string, account: string | null, details: Record<string, unknown> | null): string {
  if (Array.isArray(details?.missing) && details.missing.length) return `${account ?? 'This account'} doesn't allow this. Reconnect it to give Otterflo full access.`;
  const note = typeof details?.providerNote === 'string' ? details.providerNote.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  return `${provider} doesn't let ${account ?? 'this account'} do this${note ? `: "${note}"` : '.'} Check what the account can open there.`;
}
