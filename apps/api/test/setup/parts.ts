// How the e2e suite files are divided among machines (`vitest run --shard=2/8`; CI's `API end-to-end
// tests` in .github/workflows/ci.yml): evenly by how long they take. Vitest alone gives each part the
// same number of files, and the longest part then takes twice as long as the shortest.
import { basename } from 'node:path';
import { BaseSequencer, type TestSpecification } from 'vitest/node';

/**
 * Seconds on GitHub's machines (2026-12-29) of the files that take the longest. They only make the
 * parts even: a wrong or missing number never leaves a file out. Add a file that takes 18 or more.
 */
export const SLOW_FILES: Readonly<Record<string, number>> = {
  'card-replaces': 139,
  'card-messages': 82,
  'ready-to-merge': 78,
  'hidden-names': 48,
  history: 35,
  plugins: 33,
  'routine-own-rules': 22,
  'card-late-ends': 21,
  'card-outcomes': 21,
  'change-plugin-rules': 20,
  'chat-events': 20,
  'mcp-local-sessions': 20,
  runs: 20,
};
/** What any other file takes, about. */
const USUAL = 6;

const nameOf = (path: string) => basename(path, '.e2e-spec.ts');

/**
 * The files of part `index` (from 1) of `count`: the longest first, each to the part with the least
 * to do so far. The same files give the same parts on every machine, whatever order they come in.
 */
export function filesOfPart(paths: readonly string[], index: number, count: number): string[] {
  const seconds = (path: string) => SLOW_FILES[nameOf(path)] ?? USUAL;
  const parts = Array.from({ length: count }, () => ({ total: 0, paths: [] as string[] }));
  for (const path of [...paths].sort((a, b) => seconds(b) - seconds(a) || (a < b ? -1 : 1))) {
    const least = parts.reduce((one, other) => (other.total < one.total ? other : one));
    least.total += seconds(path);
    least.paths.push(path);
  }
  return parts[index - 1]!.paths;
}

/** Vitest's own order of files, and the parts above. */
export class EvenParts extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!;
    const mine = new Set(filesOfPart(files.map((file) => file.moduleId), index, count));
    return files.filter((file) => mine.has(file.moduleId));
  }
}
