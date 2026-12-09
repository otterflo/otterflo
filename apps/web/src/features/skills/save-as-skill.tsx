import { useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { toast } from "@otterflo/ui/components/sonner";
import { api } from "@/lib/api";
import { BUILT_IN_AGENT_ID } from "@/lib/agents/agents";
import { defaultPlace, type SkillPlace } from "./places";
import { PlacePicker, useSkillPlaces } from "./skill-bits";

/*
 * "Save as a skill" from a chat's menu (contracts/skills.md, "Save as a skill"): the chat's agent
 * drafts the skill from the chat (the steps that worked, the template it ended with, what to
 * check) and saves it with save_skill. The person picks where it lives here, defaulting to a
 * teamspace they can write, and that pick is their Share.
 */

/** What the chat's agent is asked, with the place the person picked. */
export function saveAsSkillMessage(place: Pick<SkillPlace, "label" | "target"> | null): string {
  if (!place) return "Save what we did here as a skill.";
  if (place.target.scope === "personal") return "Save what we did here as a skill, just for me (in my Private).";
  if (place.target.scope === "workspace") return `Save what we did here as a skill for everyone (${place.label}).`;
  return `Save what we did here as a skill for ${place.label}.`;
}

export function SaveAsSkillDialog({
  chatId,
  agentId,
  open,
  onOpenChange,
}: {
  chatId: string;
  agentId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const labelId = useId();
  const places = useSkillPlaces();
  const [picked, setPicked] = useState<SkillPlace | null>(null);
  const [sending, setSending] = useState(false);
  const place = picked ?? defaultPlace(places, null);

  const send = async () => {
    setSending(true);
    try {
      await api.postMessage(chatId, { content: saveAsSkillMessage(place), agent: { id: agentId ?? BUILT_IN_AGENT_ID } });
      void queryClient.invalidateQueries({ predicate: (query) => query.queryKey.includes(chatId) });
      onOpenChange(false);
      toast.success("Asked the agent to save it as a skill", { description: "It drafts the skill from this chat and says when it's saved, with Undo." });
    } catch (error) {
      toast.error("Couldn't ask the agent", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>Save as a skill</DialogTitle>
          <DialogDescription>The agent writes down how this chat's job was done (its steps, the template it ended with, what to check) so agents do it the same way next time.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <span id={labelId} className="text-xs font-medium text-foreground">
            Lives in
          </span>
          <PlacePicker places={places} value={place} onChange={setPicked} labelId={labelId} />
          {place ? <span className="text-xs text-muted-foreground">{place.hint}</span> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" shortcut="escape" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button shortcut="mod+enter" loading={sending} disabled={!place} onClick={() => void send()}>
            Save as a skill
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
