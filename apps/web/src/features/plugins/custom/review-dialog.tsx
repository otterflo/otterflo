import { useEffect, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { toast } from "@otterflo/ui/components/sonner";
import { failureText } from "@/lib/http/failure-text";
import type { Rule } from "../types";
import { useReviewTools } from "./api";
import { ToolRows } from "./tool-list";
import { isPending, reviewStartRule, staysWaiting, toolCount } from "./tools";
import type { McpServerPage } from "./types";

/** The rules a review starts on: each waiting tool's own, and a suspicious one stays blocked. */
export function reviewRules(tools: McpServerPage["tools"]): Record<string, Rule> {
  return Object.fromEntries(tools.filter(isPending).map((tool) => [tool.name, reviewStartRule(tool)]));
}

/** The tools a server added or changed, and those that read like instructions to an agent, each with the rule it gets once someone has looked. */
export function ReviewToolsDialog({ page, workspaceId, open, onClose }: { page: McpServerPage; workspaceId: string; open: boolean; onClose: () => void }) {
  const waiting = page.tools.filter(isPending);
  const [rules, setRules] = useState<Record<string, Rule>>(() => reviewRules(page.tools));
  const review = useReviewTools(workspaceId);
  useEffect(() => {
    if (open) setRules(reviewRules(page.tools));
  }, [open]);
  // A tool that came meanwhile is still to be read. And one that is left blocked where the workspace locks
  // something looser goes on waiting: reviewed, it would have the lock's rule.
  const reviewed = Object.fromEntries(waiting.flatMap((tool) => (rules[tool.name] && !staysWaiting(tool, rules[tool.name]!) ? [[tool.name, rules[tool.name]!]] : [])));
  const save = () =>
    review.mutate(
      { serverId: page.server.id, tools: reviewed },
      {
        onSuccess: () => {
          toast.success("Reviewed", { description: `${page.server.name}’s tools follow the rules you picked.` });
          onClose();
        },
        onError: (error) => toast.error("Couldn’t save the review", { description: failureText(error, "Try again in a moment.") }),
      },
    );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>
            Review {toolCount(waiting.length)} of {page.server.name}
          </DialogTitle>
          <DialogDescription>Read what each one says it does, and pick what agents may do with it. The rest of {page.server.name} keeps working as it is.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] overflow-y-auto">
          <ToolRows
            tools={waiting.filter((tool) => Object.hasOwn(rules, tool.name))}
            picked={rules}
            busy={review.isPending}
            whole
            onPick={(tool, rule) => setRules((previous) => ({ ...previous, [tool.name]: rule }))}
          />
        </div>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button shortcut="mod+enter" loading={review.isPending} disabled={Object.keys(reviewed).length === 0} onClick={save}>
            Save rules
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
