import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { errorText, firingQuery, firingsQuery, FIRINGS_PAGE, routinesApi } from "./api";
import { mergeFirings } from "./past";
import { readResults } from "./results";
import type { Firing, Routine } from "./types";

export interface Firings {
  /** The newest first. Null while the first of them are read. */
  all: readonly Firing[] | null;
  failed: boolean;
  retry: () => void;
  /** There are older ones that aren't here yet. */
  hasOlder: boolean;
  loadOlder: () => void;
  loadingOlder: boolean;
}

/**
 * A routine's starts: the newest are read again every few seconds, and older ones stay once they were asked
 * for. `takenOverAt`: since when it works for its owner, when somebody made it for themselves.
 */
export function useFirings({ id: routineId, owner, keeper, lanes }: Pick<Routine, "id" | "owner" | "keeper" | "lanes">, takenOverAt: string | null): Firings {
  const { workspace } = useActiveWorkspace();
  const newest = useQuery(firingsQuery(workspace.id, routineId));
  /** Those that aren't among the newest any more, and what was asked for. */
  const [known, setKnown] = useState<readonly Firing[]>([]);
  const [isEnd, setIsEnd] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const { data } = newest;
  useEffect(() => {
    if (data) setKnown((now) => mergeFirings(now, data));
  }, [data]);
  const all = useMemo(() => (data ? readResults(mergeFirings(known, data), { owner, keeper, lanes }, takenOverAt) : null), [known, data, owner, keeper, lanes, takenOverAt]);

  const loadOlder = async () => {
    const last = all?.at(-1);
    if (!last || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await routinesApi.firings(routineId, { limit: FIRINGS_PAGE, before: last.id });
      setKnown((now) => mergeFirings(page, now));
      setIsEnd(page.length < FIRINGS_PAGE);
    } catch (error) {
      toast.error("Couldn't load older ones", { description: errorText(error) });
    } finally {
      setLoadingOlder(false);
    }
  };

  return {
    all,
    failed: newest.isError && !data,
    retry: () => void newest.refetch(),
    hasOlder: !isEnd && (data?.length ?? 0) >= FIRINGS_PAGE,
    loadOlder: () => void loadOlder(),
    loadingOlder,
  };
}

/** The start an address asks for, also one that isn't among those that were read. Null while it is looked for, and when there is no such start. */
export function useAskedFiring(routineId: string, firingId: string | undefined, all: readonly Firing[] | null): Firing | null {
  const here = all?.find(({ id }) => id === firingId) ?? null;
  const read = useQuery({ ...firingQuery(routineId, firingId ?? ""), enabled: Boolean(firingId && all && !here) });
  return firingId ? (here ?? read.data ?? null) : null;
}
