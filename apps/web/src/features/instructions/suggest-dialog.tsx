import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Field, FieldDescription, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { toast } from "@otterflo/ui/components/sonner";
import { Textarea } from "@otterflo/ui/components/textarea";
import { cn } from "@otterflo/ui/lib/utils";
import { isApiError } from "@/lib/http/errors";
import { instructionKeys, instructionsApi } from "./api";
import { layerTitle, limitText, MAX_REASON } from "./model";
import type { RequestScope } from "./types";

/** What a suggestion is for: the workspace's instructions, or a team's file, as it is now. */
export interface SuggestTarget {
  scope: RequestScope;
  team: { id: string; name: string } | null;
  content: string;
  version: number;
}

/**
 * "Suggest a change" (contracts/agents-anywhere.md, "Instructions"): the new text and one
 * sentence why, sent to the workspace's owners and admins, who see it in their Inbox as they see
 * an agent's request. The outcome comes back to the person's Inbox.
 */
export function SuggestDialog({ workspaceId, target, onClose }: { workspaceId: string; target: SuggestTarget | null; onClose: () => void }) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      {target ? <SuggestForm key={`${target.scope}:${target.team?.id ?? ""}:${target.version}`} workspaceId={workspaceId} target={target} onClose={onClose} /> : null}
    </Dialog>
  );
}

function SuggestForm({ workspaceId, target, onClose }: { workspaceId: string; target: SuggestTarget; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [content, setContent] = useState(target.content);
  const [reason, setReason] = useState("");
  const count = limitText(target.scope, content);
  const unchanged = content === target.content;
  const send = useMutation({
    mutationFn: () => instructionsApi.suggest(workspaceId, { scope: target.scope, teamId: target.team?.id, content, baseVersion: target.version, reason: reason.trim() }),
    onSuccess: (asked) => {
      toast.success("Sent for approval", { description: asked.message.replace(/; carry on\.$/, ".") });
      void queryClient.invalidateQueries({ queryKey: instructionKeys.inbox(workspaceId) });
      onClose();
    },
    onError: (error) =>
      toast.error(isApiError(error, "conflict") ? "They changed while you wrote" : "Couldn't send it", {
        description: isApiError(error, "conflict") ? "Close this, look at them again, then suggest your change." : error.message,
      }),
  });
  const ready = !unchanged && !count.over && reason.trim().length > 0;

  return (
    <DialogContent className="sm:max-w-[640px]">
      <DialogHeader>
        <DialogTitle>Suggest a change</DialogTitle>
        <DialogDescription>
          {layerTitle(target.scope, target.team)} change when an owner or admin approves. They see what you changed and why, in their Inbox.
        </DialogDescription>
      </DialogHeader>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) send.mutate();
        }}
      >
        <Field>
          <FieldLabel htmlFor="suggest-content">{target.scope === "team" ? `/${target.team?.name}/AGENTS.md` : "Instructions for every agent"}</FieldLabel>
          <Textarea
            id="suggest-content"
            autoFocus
            value={content}
            onChange={(event) => setContent(event.target.value)}
            className="max-h-[320px] min-h-[180px] font-mono text-[13px] leading-5"
          />
          <FieldDescription className={cn("tabular-nums", count.over && "font-medium text-destructive")}>{count.text} characters</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="suggest-reason">Why</FieldLabel>
          <Input
            id="suggest-reason"
            value={reason}
            maxLength={MAX_REASON}
            placeholder="One sentence for the approvers"
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
          <Button type="submit" shortcut="mod+enter" loading={send.isPending} disabled={!ready}>
            Send for approval
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
