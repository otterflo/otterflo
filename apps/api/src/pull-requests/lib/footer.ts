// What Otterflo adds under the words it posts on GitHub (contracts/github-accounts.md,
// "Attribution"): "Alex Morgan via Otterflo" for a person's comment through the App, and the
// agents' footer ("By Claude Code for Alex Morgan, through Otterflo."). Framework-free.

/** The most GitHub takes in one comment, less room for the footer. */
export const MAX_BODY = 60_000;

/** `text`, then a rule and the footer. */
export function withFooter(body: string, footer: string): string {
  const text = body.trim();
  return `${text ? `${text.slice(0, MAX_BODY)}\n\n` : ''}---\n${footer}`;
}

/** A person's comment through the App. */
export function viaOtterflo(body: string, name: string): string {
  return withFooter(body, `${name} via Otterflo`);
}

/** An agent's comment, as today's GitHub tools sign them. */
export function byAgent(body: string, agent: string, person: string): string {
  return withFooter(body, `By ${agent} for ${person}, through Otterflo.`);
}

const FOOTER = /(?:^|\n\n)---\n(?:[^\n]+ via Otterflo|By [^\n]+, through Otterflo\.)\s*$/;

/** The text without the line Otterflo put under it. A rule and a last line of the writer's own stay. */
export function withoutFooter(body: string): string {
  return body.replace(FOOTER, '');
}
