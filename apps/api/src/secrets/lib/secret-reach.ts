// Whether a change of a workspace's secrets gives a run one it didn't get before (contracts/secrets.md,
// "With an API key"). A run gets one secret per name, the narrowest, so one that goes, moves or takes
// another name can let a wider one through: this compares what runs get before and after, not one
// secret's fields. Framework-free.
import { isAtOrInside } from '../../github/lib/mount-paths.js';
import { applies, covers, narrowest, type RunPlaces, type ScopedSecret, SECRET_USES, type SecretUse } from './secret-rules.js';

export interface UsableSecret extends ScopedSecret {
  uses: readonly SecretUse[];
  routineIds: readonly string[] | null;
}

interface KindOfRun {
  use: SecretUse;
  routineId: string | null;
  places: RunPlaces;
}

/** The folders above one, from its team folder down: `/Development` and `/Development/projects` for `/Development/projects/web`. */
const above = (path: string): string[] => {
  const names = path.split('/').filter(Boolean);
  return names.slice(1).map((_, i) => `/${names.slice(0, i + 1).join('/')}`);
};

/** The runs these secrets tell apart: any other run gets what one of them gets. */
function* kindsOfRuns(secrets: readonly UsableSecret[]): Generator<KindOfRun> {
  const repos = secrets.flatMap(({ kind, path, mountId }) => (kind === 'repo' && path && mountId ? [{ path, mountId }] : []));
  // Runs in a folder one is set for, or above a repo: with the repos inside it checked out, or in a
  // folder below it that has none.
  const folders = new Set([...secrets.flatMap(({ path }) => path ?? []), ...repos.flatMap(({ path }) => above(path))].map((path) => path.toLowerCase()));
  const inFolders: RunPlaces[] = [{ folder: '/', checkouts: [], reach: null }];
  for (const folder of folders) {
    const checkouts = repos.filter(({ path }) => isAtOrInside(path, folder)).map(({ mountId }) => mountId);
    inFolders.push({ folder, checkouts: [], reach: null }, { folder, checkouts, reach: null });
  }
  // Chat runs of people who can open none of their team folders, one or two: two show which of two secrets wins.
  const teams = [...new Set(secrets.flatMap(({ teamId }) => teamId ?? []))];
  const opened = [[], ...teams.flatMap((team, i) => teams.slice(i).map((other) => [team, other]))];
  const inChats: RunPlaces[] = opened.map((reach) => ({ folder: null, checkouts: [], reach: new Set(reach) }));
  // A chat's helper works in its task's folder, and a failed check can be fixed from a chat, so both have both.
  const places: Record<SecretUse, RunPlaces[]> = {
    tasks_that_change_it: inFolders,
    fixing_failed_checks: [...inFolders, ...inChats],
    routines: inFolders,
    chats: [...inFolders, ...inChats],
  };
  const routines = [null, ...new Set(secrets.flatMap(({ routineIds }) => routineIds ?? []))];
  for (const use of SECRET_USES) {
    for (const place of places[use]) {
      for (const routineId of use === 'routines' ? routines : [null]) yield { use, routineId, places: place };
    }
  }
}

/** The ids of the secrets a run gets, as SecretRunsService picks them. */
const givenTo = (run: KindOfRun, secrets: readonly UsableSecret[]): string[] =>
  narrowest(secrets.filter((secret) => covers(secret, run.use, run.routineId) && applies(secret, run.places))).map(({ id }) => id);

/** Whether any run gets a secret after a change that it didn't get before. Both lists oldest first, as runs read them. */
export function reachesFurther(before: readonly UsableSecret[], after: readonly UsableSecret[]): boolean {
  for (const run of kindsOfRuns([...before, ...after])) {
    const had = givenTo(run, before);
    if (givenTo(run, after).some((id) => !had.includes(id))) return true;
  }
  return false;
}
