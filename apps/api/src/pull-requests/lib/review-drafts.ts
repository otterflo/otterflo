// A person's draft line comments, sent with their review (contracts/pull-request-review.md,
// "Reviews"): each as one of the review's `comments`, GitHub's shape. Framework-free.
import type { DiffAnchor } from '@otterflo/diff';
import { viaOtterflo } from './footer.js';

/** At most this many drafts per person and pull request. */
export const MAX_DRAFTS = 100;

export interface ReviewComment {
  path: string;
  line: number;
  side: 'LEFT' | 'RIGHT';
  start_line?: number;
  start_side?: 'LEFT' | 'RIGHT';
  body: string;
}

/** GitHub's review comment for a draft: a range only when it starts on another line. */
export function reviewComment(draft: { anchor: DiffAnchor; body: string }, footerName: string | null): ReviewComment {
  const { anchor } = draft;
  const range = anchor.startLine !== undefined && anchor.startLine !== null && (anchor.startLine !== anchor.line || (anchor.startSide ?? anchor.side) !== anchor.side);
  return {
    path: anchor.path,
    line: anchor.line,
    side: anchor.side,
    ...(range ? { start_line: anchor.startLine!, start_side: anchor.startSide ?? anchor.side } : {}),
    body: footerName ? viaOtterflo(draft.body, footerName) : draft.body.trim(),
  };
}

/** A line comment's GitHub body fields, from an anchor. */
export function anchorFields(anchor: DiffAnchor): { path: string; line: number; side: 'LEFT' | 'RIGHT'; start_line?: number; start_side?: 'LEFT' | 'RIGHT' } {
  const { body: _body, ...fields } = reviewComment({ anchor, body: '' }, null);
  return fields;
}

/** Whether an anchor is one GitHub could take: a path, a side and lines from 1, a range going down. */
export function validAnchor(anchor: unknown): anchor is DiffAnchor {
  if (!anchor || typeof anchor !== 'object') return false;
  const value = anchor as Record<string, unknown>;
  const line = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 10_000_000;
  const side = (s: unknown) => s === 'LEFT' || s === 'RIGHT';
  if (typeof value.path !== 'string' || !value.path || value.path.length > 4096 || value.path.includes('\0')) return false;
  if (!side(value.side) || !line(value.line)) return false;
  if (value.startLine !== undefined && value.startLine !== null) {
    if (!line(value.startLine)) return false;
    if (value.startSide !== undefined && value.startSide !== null && !side(value.startSide)) return false;
    if ((value.startSide ?? value.side) === value.side && (value.startLine as number) > (value.line as number)) return false;
  }
  return true;
}
