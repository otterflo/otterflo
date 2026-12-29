import { CUT } from "@otterflo/ui/lib/cut-text";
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
    <div className="flex min-w-0 flex-col gap-1 rounded-lg bg-subtle px-3 py-2" data-follow-up={block.mode}>
      <span className="flex min-w-0 items-center gap-1.5 text-[12px] leading-4 text-muted-foreground">
        <HugeiconsIcon icon={Message01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
        <span {...CUT} className="min-w-0 truncate font-medium text-foreground">
          {followUpAuthor(block.from)}
        </span>
        {note ? <span className="shrink-0">{note}</span> : null}
      </span>
      <Markdown text={block.text} size="chat" className="gap-1.5 wrap-anywhere [&_li]:text-sm/5 [&_p]:text-sm/5 [&_p]:whitespace-pre-line" />
    </div>
  );
}
