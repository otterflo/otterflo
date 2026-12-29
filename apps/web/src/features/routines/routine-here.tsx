import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { useEffect } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { Crumbs } from "@otterflo/ui/components/page-header";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at, idFromSlug } from "@/lib/links";
import { missingName } from "@/features/empty/missing-name";
import { MissingPage } from "@/features/empty/missing-page";
import { PageTop } from "@/shell/page-top";
import { errorText, routineKeys, routineQuery } from "./api";
import type { Routine } from "./types";

export interface RoutineHere {
  id: string;
  /** What is known of it, at first from the list. Nothing once it is gone. */
  routine: Routine | undefined;
  /** It was read itself, and not only as one of the list. */
  isRead: boolean;
  isGone: boolean;
  read: UseQueryResult<Routine>;
}

/** The routine the address names, for its page and its settings. */
export function useRoutineHere(): RoutineHere {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const params = useParams({ strict: false }) as { routine: string };
  const id = idFromSlug(params.routine) ?? "";
  const read = useQuery({
    ...routineQuery(workspace.id, id),
    enabled: id !== "",
    // The list knows most of it, so the page is there at once.
    placeholderData: () => queryClient.getQueryData<Routine[]>(routineKeys.list(workspace.id))?.find((routine) => routine.id === id),
  });
  const known = read.isPlaceholderData ? undefined : read.data;
  // The list follows what is read here, and so does the side panel.
  useEffect(() => {
    if (known) queryClient.setQueryData<Routine[]>(routineKeys.list(workspace.id), (list) => list?.map((item) => (item.id === known.id ? known : item)));
  }, [known]);
  // Gone counts at once. Anything else that goes wrong leaves what was read on the screen.
  const isGone = !id || isApiError(read.error, "not_found") || isApiError(read.error, "forbidden");
  return { id, routine: isGone ? undefined : read.data, isRead: known !== undefined, isGone, read };
}

/** The way back to all of them, in the top row. */
export const ALL_ROUTINES = { icon: <ColorIcon name="routines" />, label: "All routines", render: <Link {...at.routines()} /> };

/** In place of a routine that isn't there, or that can't be read now. */
export function RoutineNotHere({ here: { isGone, read } }: { here: RoutineHere }) {
  const params = useParams({ strict: false }) as { routine: string };
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <PageTop>
        <Crumbs items={[ALL_ROUTINES, { label: isGone ? "Not here" : "Routine" }]} />
      </PageTop>
      {isGone ? (
        <MissingPage name={missingName(params.routine)} />
      ) : (
        <EmptyState
          title="Can't show this routine"
          as="h1"
          note={errorText(read.error)}
          action={
            <Button size="page" loading={read.isFetching} onClick={() => void read.refetch()}>
              Try again
            </Button>
          }
        />
      )}
    </div>
  );
}
