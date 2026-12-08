import { QueryClient, QueryClientContext, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useContext } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { errorMessage } from "@/features/tasks/api";
import { iconsApi } from "./api";
import { prepareIcon } from "./crop";

/*
 * The workspace's icons as one map from node id to icon value, read once and shared by every row
 * that draws one (tree, tabs, breadcrumbs, search, Home). A change made here shows at once; others'
 * changes show at the next read (focus, or within a minute).
 */

export const iconKeys = {
  map: (workspaceId: string) => ["workspaces", workspaceId, "icons", "map"] as const,
  uploads: (workspaceId: string) => ["workspaces", workspaceId, "icons", "uploads"] as const,
};

const EMPTY: ReadonlyMap<string, string> = new Map();

/** The active workspace's id, or null outside the app frame (galleries), where nothing is read. */
export function useIconWorkspaceId(): string | null {
  return useContext(ActiveWorkspaceContext)?.workspace.id ?? null;
}

/**
 * A stand-in for rows drawn without the app's query client (a page rendered alone, in a test):
 * with it nothing is read, and every item shows its type icon.
 */
const IDLE_CLIENT = new QueryClient();

/** Node id → icon value, for the active workspace. Empty until read, and outside the app frame. */
export function useItemIcons(): ReadonlyMap<string, string> {
  const own = useContext(QueryClientContext);
  const active = useIconWorkspaceId();
  const workspaceId = own ? active : null;
  const query = useQuery(
    {
      queryKey: iconKeys.map(workspaceId ?? ""),
      queryFn: async () => new Map((await iconsApi.list(workspaceId!)).icons.map((row) => [row.nodeId, row.icon])) as ReadonlyMap<string, string>,
      enabled: Boolean(workspaceId),
      staleTime: 30_000,
      refetchInterval: 60_000,
      // An older server without the route: no icons, quietly.
      retry: false,
    },
    own ?? IDLE_CLIENT,
  );
  return query.data ?? EMPTY;
}

/** One node's icon value, or null. */
export function useNodeIcon(nodeId: string | null | undefined): string | null {
  const icons = useItemIcons();
  return nodeId ? (icons.get(nodeId) ?? null) : null;
}

/** Sets or clears a node's icon, shown at once; put back with a message when the API refuses. */
export function useSetIcon() {
  const workspaceId = useIconWorkspaceId();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ nodeId, icon }: { nodeId: string; icon: string | null }) => iconsApi.set(workspaceId!, nodeId, icon),
    onMutate: async ({ nodeId, icon }) => {
      if (!workspaceId) return { before: undefined };
      const key = iconKeys.map(workspaceId);
      await client.cancelQueries({ queryKey: key });
      const before = client.getQueryData<ReadonlyMap<string, string>>(key);
      const next = new Map(before ?? []);
      if (icon) next.set(nodeId, icon);
      else next.delete(nodeId);
      client.setQueryData(key, next);
      return { before };
    },
    onError: (error, _input, context) => {
      if (workspaceId) client.setQueryData(iconKeys.map(workspaceId), context?.before);
      toast.error(errorMessage(error, "The icon wasn't saved. Try again."));
    },
    onSettled: () => {
      if (!workspaceId) return;
      void client.invalidateQueries({ queryKey: iconKeys.map(workspaceId) });
      // A task's or project's icon lives in its file: lists show it from the index.
      void client.invalidateQueries({ queryKey: ["workspaces", workspaceId, "tasks"] });
    },
  });
}

/** The workspace's uploaded icons, newest first ("Uploaded in <workspace>"). */
export function useIconUploads(enabled = true) {
  const workspaceId = useIconWorkspaceId();
  return useQuery({
    queryKey: iconKeys.uploads(workspaceId ?? ""),
    queryFn: async () => (await iconsApi.uploads(workspaceId!)).uploads,
    enabled: enabled && Boolean(workspaceId),
    staleTime: 60_000,
    retry: false,
  });
}

/** Crops and uploads an image; answers the new upload. */
export function useUploadIcon() {
  const workspaceId = useIconWorkspaceId();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (file: File) => iconsApi.upload(workspaceId!, await prepareIcon(file)),
    onSuccess: () => {
      if (workspaceId) void client.invalidateQueries({ queryKey: iconKeys.uploads(workspaceId) });
    },
  });
}

/** Sets or clears a teamspace's own icon (`PATCH …/teams/:teamId`), shown at once in every square. */
export function useSetTeamIcon() {
  const workspaceId = useIconWorkspaceId();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ teamId, icon }: { teamId: string; icon: string | null }) => api.updateTeam(workspaceId!, teamId, { customIcon: icon }),
    onMutate: async ({ teamId, icon }) => {
      if (!workspaceId) return { before: undefined };
      const key = queryKeys.teams(workspaceId);
      await client.cancelQueries({ queryKey: key });
      const before = client.getQueryData<Team[]>(key);
      if (before) client.setQueryData<Team[]>(key, before.map((team) => (team.id === teamId ? { ...team, customIcon: icon } : team)));
      return { before };
    },
    onError: (error, _input, context) => {
      if (workspaceId && context?.before) client.setQueryData(queryKeys.teams(workspaceId), context.before);
      toast.error(errorMessage(error, "The icon wasn't saved. Try again."));
    },
    onSettled: () => {
      if (!workspaceId) return;
      void client.invalidateQueries({ queryKey: queryKeys.teams(workspaceId) });
      void client.invalidateQueries({ queryKey: iconKeys.map(workspaceId) });
      // The session's teams (/v1/me) carry it too.
      void client.invalidateQueries({ queryKey: queryKeys.me });
    },
  });
}
