// grep_files inside a repo folder (contracts/github.md, "Agents' file tools in a repo folder"): the
// lines of files read through "Reads" that match a pattern, with RE2's syntax and linear-time
// matching (re2js), as the storage service's grep matches with Rust's regex: no backreferences or
// look-around, and no pattern can take exponential time. Framework-free.
import { RE2JS } from 're2js';

/** The bounds of one search in a repo. */
export const REPO_GREP = {
  /** Files listed under the path, at most. */
  listed: 1000,
  /** Folders read to list them. */
  folders: 40,
  /** Files read and searched. */
  files: 150,
  /** Bytes read in all. */
  bytes: 4 * 1024 * 1024,
  /** A file larger than this is skipped. */
  fileBytes: 256 * 1024,
  /** A matching line is shown up to this many characters. */
  lineChars: 500,
} as const;

export class RepoGrepPatternError extends Error {}

/** The pattern as a line matcher, or RepoGrepPatternError in plain words. */
export function lineMatcher(pattern: string, ignoreCase: boolean): (line: string) => number | null {
  let compiled: RE2JS;
  try {
    compiled = RE2JS.compile(pattern, ignoreCase ? RE2JS.CASE_INSENSITIVE : 0);
  } catch (error) {
    throw new RepoGrepPatternError(`That pattern isn't a regular expression this search reads: ${error instanceof Error ? error.message : String(error)}`);
  }
  return (line) => {
    const matcher = compiled.matcher(line);
    return matcher.find() ? matcher.start() + 1 : null;
  };
}

export interface RepoGrepMatch {
  path: string;
  line: number;
  column: number;
  text: string;
}

/** The matching lines of one file's text, at most `max`. */
export function matchLines(path: string, text: string, match: (line: string) => number | null, max: number): RepoGrepMatch[] {
  const found: RepoGrepMatch[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length && found.length < max; i++) {
    const column = match(lines[i]!);
    if (column === null) continue;
    const line = lines[i]!;
    found.push({ path, line: i + 1, column, text: line.length > REPO_GREP.lineChars ? `${line.slice(0, REPO_GREP.lineChars)}…` : line });
  }
  return found;
}
