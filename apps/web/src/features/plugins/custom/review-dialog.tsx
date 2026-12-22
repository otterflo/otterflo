import { useEffect, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { toast } from "@otterflo/ui/components/sonner";
import type { Rule } from "../types";
import { useReviewTools } from "./api";
import { ToolList } from "./tool-list";
import { isPending, reviewStartRule } from "./tools";
import type { McpServerPage } from "./types";

/** The rules a review starts on: each waiting tool's own (suspicious ones Off). */
export function reviewRules(tools: McpServerPage["tools"]): Record<string, Rule> {
  return Object.fromEntries(tools.filter(isPending).map((tool) => [tool.name, reviewStartRule(tool)]));
}

/**
 * Review (P22's banner, owners and admins): the tools a server added or changed, and any whose
 * description reads like instructions to an agent, each with the rule it gets once reviewed. A new
 * or changed tool starts on what its hints say; a suspicious one stays Off unless someone picks
 * otherwise. Save sends them all; they go active.
 */
export function ReviewToolsDialog({ page, workspaceId, open, onClose }: { page: McpServerPage; workspaceId: string; open: boolean; onClose: () => void }) {
  const waiting = page.tools.filter(isPending);
  const [rules, setRules] = useState<Record<string, Rule>>(() => reviewRules(page.tools));
  const review = useReviewTools(workspaceId);
  useEffect(() => {
    if (open) setRules(reviewRules(page.tools));
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>
            Review {waiting.length} {waiting.length === 1 ? "tool" : "tools"} of {page.server.name}
          </DialogTitle>
          <DialogDescription>Read what each one says it does. Agents can use them under the rules you pick here; the rest of {page.server.name} keeps working as it is.</DialogDescription>
        </DialogHeader>
        <div className="@container max-h-[60vh] overflow-y-auto">
          <ToolList
            label="Tools to review"
            tools={waiting.map((tool) => ({ ...tool, rule: rules[tool.name] }))}
            rules={rules}
            canManage
            busy={review.isPending}
            onPick={(tool, rule) => setRules((previous) => ({ ...previous, [tool.name]: rule }))}
          />
        </div>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button
            loading={review.isPending}
            onClick={() =>
              review.mutate(
                { serverId: page.server.id, tools: rules },
                {
                  onSuccess: () => {
                    toast.success("Reviewed", { description: `${page.server.name}’s tools follow the rules you picked.` });
                    onClose();
                  },
                  onError: (error) => toast.error("Couldn’t save the review", { description: error instanceof Error ? error.message : undefined }),
                },
              )
            }
          >
            Save rules
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
