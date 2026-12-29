import { useRouter } from "@tanstack/react-router";
import { useCallback } from "react";
import { workspaceSlugOf } from "@/lib/links";

/**
 * Asks whether the person is still in the workspace they wrote a message in. The chat it makes can come
 * after they went to another one, and an address without a workspace is one in the workspace they are in
 * now: the chat would open where it doesn't belong.
 */
export function useStillIn(workspaceSlug: string): () => boolean {
  const router = useRouter();
  // Where they are going counts, also while its page still loads.
  return useCallback(() => workspaceSlugOf(router.latestLocation.pathname) === workspaceSlug, [router, workspaceSlug]);
}
