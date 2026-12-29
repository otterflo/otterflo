// What a client may ask Files Home for besides its usual answer (contracts/product-api.md, "Files
// Home", "More on request"). Without `include` the answer is what it always was. Framework-free.
import { invalid } from '../../common/lib/errors.js';

export const HOME_INCLUDES = ['own', 'repos', 'lines', 'routines'] as const;
export type HomeInclude = (typeof HOME_INCLUDES)[number];

/** `?include=own,repos,lines,routines`, in any order. 400 for a name that isn't one of them. */
export function parseInclude(value: string | undefined): ReadonlySet<HomeInclude> {
  const names = (value ?? '').split(',').flatMap((name) => name.trim() || []);
  return new Set(
    names.map((name) => {
      const known = HOME_INCLUDES.find((each) => each === name);
      if (!known) throw invalid(`include takes ${HOME_INCLUDES.join(', ')}, with commas between them.`);
      return known;
    }),
  );
}
