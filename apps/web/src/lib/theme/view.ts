import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useContext } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { meSettingsKey, saveMeSettings, type MeSettings } from "@/features/settings/me-settings";
import { queryKeys } from "@/lib/api/queries";
import type { Me } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";

/**
 * How much the pages show: `detailed` while the person has "More detail" on (the workspace's menu,
 * and Settings › Look), else `simple` (contracts/product-api.md, "More detail"). It only adds to a
 * page: the layout, the sizes and the words stay the same. The choice is the person's and is kept on
 * the server, so it goes with them to every device, unlike light and dark.
 */
export type View = "simple" | "detailed";

/** A server from before More detail leaves it out. */
export function viewFor(me: Pick<Me, "view">): View {
  return me.view === "detailed" ? "detailed" : "simple";
}

/**
 * The person's view, for every screen under the app frame; "simple" outside one. It is what the
 * frame had in its last render, not the `me` query's, so every screen changes together
 * (lib/api/use-workspace.ts).
 */
export function useView(): View {
  const active = useContext(ActiveWorkspaceContext);
  return active ? viewFor(active.me) : "simple";
}

/**
 * Saves the person's view, then shows it: the pages change with the server's answer, not before. A
 * save that failed says so itself, so `save` never rejects.
 */
export function useSaveView(): { save: (view: View) => Promise<void>; saving: boolean } {
  const queryClient = useQueryClient();
  const { mutateAsync, isPending } = useMutation({
    // One at a time, in the order they were chosen, so the last choice is the one that stays.
    scope: { id: "view" },
    mutationFn: (view: View) => saveMeSettings({ view }),
    onSuccess: async ({ view }) => {
      // An answer to `me` already on its way was read before the save, and would put the view back:
      // it's dropped, and asked for again once the choice is in.
      const onItsWay = queryClient.isFetching({ queryKey: queryKeys.me, exact: true }) > 0;
      await queryClient.cancelQueries({ queryKey: queryKeys.me, exact: true });
      queryClient.setQueryData<Me>(queryKeys.me, (me) => me && { ...me, view });
      queryClient.setQueryData<MeSettings>(meSettingsKey, (settings) => settings && { ...settings, view });
      if (onItsWay) void queryClient.invalidateQueries({ queryKey: queryKeys.me, exact: true });
    },
    onError: (error) => {
      toast.error("Couldn't save the setting", { description: error instanceof Error ? error.message : undefined });
    },
  });
  const save = useCallback(
    async (view: View) => {
      await mutateAsync(view).catch(() => undefined);
    },
    [mutateAsync],
  );
  return { save, saving: isPending };
}
