import { HugeiconsIcon, Message01Icon } from "@otterflo/ui/lib/icons";
import { Markdown } from "@/lib/markdown";
import { followUpAuthor, followUpNote, type FollowUpBlock } from "./follow-ups";

/*
 * A lead's message in an agent's session (contracts/agent-swarms.md, "What people see", the tree):
 * where it came in among the agent's steps, from "Claude Code (lead)", with "Cut in" when the lead
 * cut the agent's turn short to give it.
 */
export function FollowUpNote({ block }: { block: FollowUpBlock }) {
  const note = followUpNote(block.mode);
  return (
    <div className="flex flex-col gap-1 rounded-md border border-border bg-muted px-2.5 py-1.5" data-follow-up={block.mode}>
      <span className="flex min-w-0 items-center gap-1.5 text-xs">
        <HugeiconsIcon icon={Message01Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate font-medium text-foreground">{followUpAuthor(block.from)}</span>
        {note ? <span className="shrink-0 text-muted-foreground">· {note}</span> : null}
      </span>
      <Markdown text={block.text} className="gap-1.5 text-xs leading-4 [overflow-wrap:anywhere] [&_p]:whitespace-pre-line" />
    </div>
  );
}
