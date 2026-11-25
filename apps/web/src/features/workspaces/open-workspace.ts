import type { QueryClient } from "@tanstack/react-query";
import type { useNavigate } from "@tanstack/react-router";
import { meQuery } from "@/lib/api/queries";
import { at, pathIn } from "@/lib/links";
import { rememberWorkspace } from "./last-workspace";

/**
 * Opens a workspace the person just made, joined or accepted, at `/w/{slug}` (with `chat` beside
 * the files, for onboarding's first answer). Reads `me` afresh, so the new workspace is in it.
 */
export async function openWorkspace(
  queryClient: QueryClient,
  navigate: ReturnType<typeof useNavigate>,
  workspaceId: string,
  options: { chat?: string | null; replace?: boolean } = {},
): Promise<void> {
  rememberWorkspace(workspaceId);
  const me = await queryClient.fetchQuery({ ...meQuery(), staleTime: 0 }).catch(() => null);
  const workspace = me?.workspaces.find((item) => item.id === workspaceId);
  const search = options.chat ? { chat: options.chat } : {};
  if (workspace) await navigate({ to: pathIn(workspace.slug, at.home()), search, replace: options.replace });
  else await navigate({ to: "/", search: {}, replace: options.replace });
}
