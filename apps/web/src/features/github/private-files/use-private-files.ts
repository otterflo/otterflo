import { queryOptions, useMutation, useQuery, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import { desktopPrivateFiles, type DesktopPrivateFiles, type PrivateFile, type PrivateFiles, type PrivateFileUses } from "@/features/desktop/bridge";
import { desktopKeys, useDesktopEvents } from "@/features/desktop/queries";
import { saveAtOnce } from "@/features/settings/api";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { RepoMount } from "../types";

/*
 * A repo's private files on this computer, from the desktop app. In a browser, in an older app, and for a
 * repo that isn't on this computer there are none, and no screen says anything about them.
 */

const NONE: PrivateFiles = { cloned: false, files: [], found: [], leftOut: [], notNow: [] };

export const privateFilesQuery = (bridge: DesktopPrivateFiles | null, workspaceId: string, userId: string, path: string) =>
  queryOptions<PrivateFiles>({
    queryKey: desktopKeys.privateFiles(userId, workspaceId, path),
    queryFn: () => (bridge ? bridge.privateFiles(workspaceId, path, { userId }) : Promise.resolve(NONE)),
    enabled: bridge !== null,
    retry: false,
    // The app says when somebody adds one. That a file came or went in the folder, only looking tells.
    staleTime: 10_000,
  });

export interface PrivateFilesHere {
  /** The ones agents here may use. */
  files: readonly PrivateFile[];
  found: readonly PrivateFile[];
  leftOut: readonly string[];
  notNow: readonly string[];
  /** Adds files. */
  add: UseMutationResult<PrivateFiles, Error, { files: string[]; uses: PrivateFileUses }>;
  /** Takes one out: agents no longer get it, and the file stays. */
  takeOut: UseMutationResult<PrivateFiles, Error, string>;
  /** Changes what may use one. It shows at once. */
  setUses: UseMutationResult<PrivateFiles, Error, { file: string; uses: PrivateFileUses }>;
  sayNotNow: UseMutationResult<PrivateFiles, Error, string[]>;
  /** The computer's file picker: a file's path in the repo, or null. */
  choose: () => Promise<string | null>;
  /** Shows one in Finder. */
  show: (file: string) => Promise<void>;
}

/** A repo's private files, or null where there can't be any. */
export function usePrivateFiles(mount: Pick<RepoMount, "path">): PrivateFilesHere | null {
  const { me, workspace } = useActiveWorkspace();
  const bridge = desktopPrivateFiles();
  const queryClient = useQueryClient();
  useDesktopEvents();
  const { path } = mount;
  const who = { userId: me.user.id };
  const query = privateFilesQuery(bridge, workspace.id, me.user.id, path);
  const { data } = useQuery(query);
  const keep = (files: PrivateFiles) => queryClient.setQueryData(query.queryKey, files);
  // Every button is on a screen that only shows with the bridge there.
  const app = () => bridge ?? Promise.reject(new Error("This is for the Otterflo app."));
  const add = useMutation({
    mutationFn: async ({ files, uses }: { files: string[]; uses: PrivateFileUses }) => (await app()).addPrivateFiles(workspace.id, path, files, uses, who),
    onSuccess: keep,
  });
  const takeOut = useMutation({ mutationFn: async (file: string) => (await app()).removePrivateFile(workspace.id, path, file, who), onSuccess: keep });
  const sayNotNow = useMutation({ mutationFn: async (files: string[]) => (await app()).notNowPrivateFiles(workspace.id, path, files, who), onSuccess: keep });
  const setUses = useMutation(
    saveAtOnce(queryClient, {
      queryKey: query.queryKey,
      change: (here: PrivateFiles, { file, uses }: { file: string; uses: PrivateFileUses }) => ({ ...here, files: here.files.map((each) => (each.path === file ? { ...each, ...uses } : each)) }),
      save: async ({ file, uses }) => (await app()).addPrivateFiles(workspace.id, path, [file], uses, who),
      onSaved: keep,
    }),
  );
  if (!bridge || !data?.cloned) return null;
  const { files, found, leftOut, notNow } = data;
  return {
    files,
    found,
    leftOut,
    notNow,
    add,
    takeOut,
    setUses,
    sayNotNow,
    choose: () => bridge.choosePrivateFile(workspace.id, path, who),
    show: (file) => bridge.showPrivateFile(workspace.id, path, file, who),
  };
}

/**
 * A path of a repo that is a private file here. `reading` until the app has said so: nobody asks the server
 * for a file before that, since only this computer has a private one.
 */
export function usePrivateFile(mount: Pick<RepoMount, "path">, path: string | null): { here: PrivateFilesHere; file: PrivateFile } | "reading" | null {
  const { me, workspace } = useActiveWorkspace();
  const here = usePrivateFiles(mount);
  const { isLoading } = useQuery(privateFilesQuery(desktopPrivateFiles(), workspace.id, me.user.id, mount.path));
  if (!path) return null;
  if (isLoading) return "reading";
  const file = here?.files.find((each) => each.path === path);
  return here && file ? { here, file } : null;
}
