/*
 * Mentions in comments (contracts/design.md, "Comments"): a body holds `<@user:ID>` and
 * `<@agent:ID>`. The reply field shows `@Name` while the person types; posting writes the tokens.
 */

export type MentionKind = "user" | "agent";

export interface MentionRef {
  kind: MentionKind;
  id: string;
}

/** A mention picked from the @ menu: what it shows as while typing. */
export interface PickedMention extends MentionRef {
  name: string;
}

export type BodySegment = { type: "text"; text: string } | ({ type: "mention" } & MentionRef);

const TOKEN = /<@(user|agent):([A-Za-z0-9_.:-]+)>/g;

export function mentionToken(ref: MentionRef): string {
  return `<@${ref.kind}:${ref.id}>`;
}

/** A body as text and mentions, in order. */
export function parseBody(body: string): BodySegment[] {
  const segments: BodySegment[] = [];
  let at = 0;
  for (const match of body.matchAll(TOKEN)) {
    if (match.index > at) segments.push({ type: "text", text: body.slice(at, match.index) });
    segments.push({ type: "mention", kind: match[1] as MentionKind, id: match[2]! });
    at = match.index + match[0].length;
  }
  if (at < body.length) segments.push({ type: "text", text: body.slice(at) });
  return segments;
}

/** Each mention in a body once, in the order they first appear. */
export function mentionsIn(body: string): MentionRef[] {
  const seen = new Set<string>();
  const refs: MentionRef[] = [];
  for (const segment of parseBody(body)) {
    if (segment.type !== "mention") continue;
    const key = `${segment.kind}:${segment.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    refs.push({ kind: segment.kind, id: segment.id });
  }
  return refs;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The text to post: each `@Name` of a picked mention becomes its token. Longer names win, so
 * "@Sam Taylor" isn't read as "@Sam". A name the person deleted from the text is simply absent.
 */
export function encodeMentions(text: string, picked: readonly PickedMention[]): string {
  const byName = new Map<string, PickedMention>();
  for (const mention of picked) if (mention.name.trim() && !byName.has(mention.name)) byName.set(mention.name, mention);
  if (byName.size === 0) return text;
  const names = [...byName.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp);
  const pattern = new RegExp(`@(${names.join("|")})(?=$|[\\s.,!?;:)\\]'"])`, "g");
  return text.replace(pattern, (_whole, name: string) => mentionToken(byName.get(name)!));
}

/** A body as plain text, with `@Name` for each mention: thread labels and previews. */
export function plainBody(body: string, nameOf: (ref: MentionRef) => string | null | undefined): string {
  return parseBody(body)
    .map((segment) => (segment.type === "text" ? segment.text : `@${nameOf(segment) ?? (segment.kind === "agent" ? "agent" : "someone")}`))
    .join("");
}

export interface MentionCandidate extends PickedMention {
  /** A second line in the menu: "Agent", or the person's email. */
  detail?: string;
}

/**
 * What the @ menu offers for what was typed after the "@": agents first (they act on a comment),
 * then people. Names that start with the query come before names that only contain it.
 */
export function mentionCandidates(query: string, candidates: readonly MentionCandidate[], limit = 8): MentionCandidate[] {
  const needle = query.trim().toLowerCase();
  const scored = candidates
    .map((candidate, index) => {
      const name = candidate.name.toLowerCase();
      const words = name.split(/\s+/);
      const rank = !needle ? 0 : name.startsWith(needle) ? 0 : words.some((word) => word.startsWith(needle)) ? 1 : name.includes(needle) ? 2 : -1;
      return { candidate, rank, index };
    })
    .filter((item) => item.rank >= 0);
  scored.sort(
    (a, b) =>
      Number(a.candidate.kind !== "agent") - Number(b.candidate.kind !== "agent") || a.rank - b.rank || a.index - b.index,
  );
  return scored.slice(0, limit).map((item) => item.candidate);
}
