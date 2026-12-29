// What changed in each file of a pull request, in plain words (contracts/pull-request-review.md,
// "Plain words for each file"): the model that writes the description says it in the same answer.
// Each is kept with the content it is about, and shows only while the file is still that.
// Framework-free.
import type { DiffFile } from '@otterflo/diff';
import { oneLine } from '../../common/lib/quoted-text.js';
import { cleanText, cutCodePoints } from '../../search/lib/text.js';
import { blobOf } from './patches.js';

export const MAX_FILE_WORDS = 20;
export const MAX_WORDS_CHARS = 80;

/** `github_pull_bodies.files`. */
export interface FileWords {
  path: string;
  /** The blob the words are about. */
  sha: string;
  what: string;
}

/** What a model said, `[{ path, what }]`, of the files it read; anything else it said is dropped. */
export function fileWords(said: unknown, read: readonly DiffFile[]): FileWords[] {
  const shas = shasOf(read);
  const words = new Map<string, FileWords>();
  for (const one of Array.isArray(said) ? (said as Array<{ path?: unknown; what?: unknown } | null>) : []) {
    if (words.size === MAX_FILE_WORDS) break;
    if (typeof one?.path !== 'string' || typeof one.what !== 'string' || words.has(one.path)) continue;
    const sha = shas.get(one.path);
    const what = plain(one.what);
    if (sha && what) words.set(one.path, { path: one.path, sha, what });
  }
  return [...words.values()];
}

/** The words of the files that are still what they are about, by path; null when there are none. */
export function wordsNow(words: readonly FileWords[], files: readonly DiffFile[]): Record<string, string> | null {
  const shas = shasOf(files);
  const now = words.filter((one) => shas.get(one.path) === one.sha);
  return now.length ? Object.fromEntries(now.map((one) => [one.path, one.what])) : null;
}

const shasOf = (files: readonly DiffFile[]) => new Map(files.map((file) => [file.path, blobOf(file)]));

function plain(text: string): string {
  const line = oneLine(cleanText(text)).replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  const cut = cutCodePoints(line, MAX_WORDS_CHARS);
  return cut === line ? line : `${cutCodePoints(line, MAX_WORDS_CHARS - 1).trimEnd()}…`;
}
