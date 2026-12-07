// Comment bodies, mentions and pins (contracts/design.md, "Comments"). Framework-free.
import { isLegacyDesignName, MANIFEST_FILE } from '@otterflo/design';
import type { CommentAnchor, CommentMention } from '../entities/file-comment.entity.js';

/** A body is at most this many characters of plain text. */
export const COMMENT_BODY_MAX = 4000;

/** `<@user:ID>` or `<@agent:ID>` in a body. */
const MENTION = /<@(user|agent):([A-Za-z0-9][A-Za-z0-9._-]{0,127})>/g;

/** The people and agents a body mentions, in order, each once (without names yet). */
export function mentionRefs(body: string): Array<Pick<CommentMention, 'type' | 'id'>> {
  const seen = new Set<string>();
  const refs: Array<Pick<CommentMention, 'type' | 'id'>> = [];
  for (const match of body.matchAll(MENTION)) {
    const type = match[1] as CommentMention['type'];
    const id = match[2]!;
    if (seen.has(`${type}:${id}`)) continue;
    seen.add(`${type}:${id}`);
    refs.push({ type, id });
  }
  return refs;
}

/** The body with each mention written as "@Name", for a person or an agent reading it. */
export function renderMentions(body: string, mentions: readonly CommentMention[]): string {
  const names = new Map(mentions.map((mention) => [`${mention.type}:${mention.id}`, mention.name]));
  return body.replace(MENTION, (whole, type: string, id: string) => {
    const name = names.get(`${type}:${id}`);
    return name ? `@${name}` : whole;
  });
}

/**
 * A body as stored: trimmed, with Windows line ends as "\n". Throws a plain-words message when it
 * is empty or too long.
 */
export function cleanBody(body: unknown): string {
  if (typeof body !== 'string') throw new CommentInputError('A comment needs text.');
  const text = body.replace(/\r\n?/g, '\n').trim();
  if (!text) throw new CommentInputError('A comment needs text.');
  if (text.length > COMMENT_BODY_MAX) throw new CommentInputError(`A comment can be at most ${COMMENT_BODY_MAX.toLocaleString('en-US')} characters.`);
  return text;
}

/** Why a comment's input can't be used, in words for the person or agent. */
export class CommentInputError extends Error {}

const ARTBOARD_ID = /^[a-z0-9]{8}$/;
const ELEMENT_ID = /^[a-z0-9]{6}$/;
/** Pins are within this many px of the element's corner. */
const MAX_OFFSET = 1_000_000;

/** A pin, checked: an artboard id, an optional layer id, and a finite position in px (rounded to 0.01). */
export function cleanAnchor(anchor: unknown): CommentAnchor {
  if (!anchor || typeof anchor !== 'object' || Array.isArray(anchor)) throw new CommentInputError('anchor must be { artboard, oid?, x, y }.');
  const { artboard, oid, x, y } = anchor as Record<string, unknown>;
  if (typeof artboard !== 'string' || !ARTBOARD_ID.test(artboard)) throw new CommentInputError('anchor.artboard must be an artboard id: 8 lower-case letters or digits.');
  if (oid !== undefined && oid !== null && (typeof oid !== 'string' || !ELEMENT_ID.test(oid))) {
    throw new CommentInputError('anchor.oid must be a layer id: 6 lower-case letters or digits.');
  }
  const position = (value: unknown, name: string) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > MAX_OFFSET) {
      throw new CommentInputError(`anchor.${name} must be a number of px.`);
    }
    return Math.round(value * 100) / 100;
  };
  return { artboard, ...(typeof oid === 'string' ? { oid } : {}), x: position(x, 'x'), y: position(y, 'y') };
}

/**
 * Whether a node is a design (contracts/design.md, "Marked by design.json"): a folder holding a
 * file named design.json, in any case, or a legacy folder whose name ends in `.design`.
 * `resolve` looks a path up as the caller.
 */
export async function isDesignNode(
  node: { kind: string; name: string; path: string },
  resolve: (path: string) => Promise<{ kind: string } | null>,
): Promise<boolean> {
  if (node.kind !== 'folder') return false;
  if (isLegacyDesignName(node.name)) return true;
  return (await resolve(`${node.path}/${MANIFEST_FILE}`))?.kind === 'file';
}
