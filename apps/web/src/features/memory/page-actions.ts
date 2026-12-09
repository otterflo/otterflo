import { toast } from "@otterflo/ui/components/sonner";
import { memoryClient, useMemorySettle } from "./api";
import { trimFact } from "./model";
import type { FactLine } from "./page-plugins";

/*
 * What a memory file's page asks the API to do (contracts/memory.md, "REST"): forget the facts a
 * person took out of the page, with the usual toast and its Undo. The page's own unsaved words go
 * first (`flush`), so the API's write of the file comes after them, not over them.
 */

const SETTLE_MS = 900;

export function useMemoryPageActions(workspaceId: string) {
  const settle = useMemorySettle(workspaceId);
  return {
    async forget(facts: readonly FactLine[], flush: () => void): Promise<void> {
      if (!facts.length) return;
      flush();
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
      const results = await Promise.allSettled(facts.map((fact) => memoryClient().forget(workspaceId, fact.id)));
      settle();
      const done = facts.filter((_, index) => results[index]!.status === "fulfilled");
      const failed = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
      if (failed && !done.length) {
        toast.error("Couldn't forget it", { description: failed.reason instanceof Error ? failed.reason.message : undefined });
        return;
      }
      toast(done.length === 1 ? "Forgot it" : `Forgot ${done.length} memories`, {
        description: done.length === 1 ? trimFact(done[0]!.text) || undefined : "They're under Recently forgotten in the Guide.",
        action: {
          label: "Undo",
          onClick: () =>
            void Promise.all(done.map((fact) => memoryClient().restore(workspaceId, fact.id))).then(settle, (error: unknown) =>
              toast.error("Couldn't bring it back", { description: error instanceof Error ? error.message : undefined }),
            ),
        },
      });
    },
  };
}
