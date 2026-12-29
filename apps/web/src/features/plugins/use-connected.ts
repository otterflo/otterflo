import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { connectedQuery, pluginsQuery } from "./api";
import { connectedItems, type ConnectedItem } from "./connected";
import { mcpServersQuery } from "./custom/api";

/**
 * What is connected, for the side panel and the Connected list. The plugins this person can see make the
 * list. How they are used and the custom plugins come from two answers more, and without one of them
 * (an older server has no custom plugins) the rest still shows.
 */
export function useConnected(): {
  /** Null while it loads, and when it can't be. */
  items: ConnectedItem[] | null;
  /** All of it is here: before that a count would still go up. */
  complete: boolean;
  failed: boolean;
  retry: () => void;
} {
  const { me, workspace } = useActiveWorkspace();
  const plugins = useQuery(pluginsQuery(workspace.id));
  const rows = useQuery({ ...connectedQuery(workspace.id), retry: false });
  const servers = useQuery({ ...mcpServersQuery(workspace.id), retry: false });
  const teams = useQuery(teamsQuery(workspace.id));
  const generalId = teams.data?.find((team) => team.isGeneral)?.id ?? null;
  const items = useMemo(
    () => (plugins.data ? connectedItems({ plugins: plugins.data, rows: rows.data ?? [], servers: servers.data ?? [], viewerId: me.user.id, generalId }) : null),
    [plugins.data, rows.data, servers.data, me.user.id, generalId],
  );
  return {
    items,
    complete: items !== null && !rows.isPending && !servers.isPending && !teams.isPending,
    failed: !plugins.data && plugins.isError,
    retry: () => void plugins.refetch(),
  };
}
