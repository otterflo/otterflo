import { useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { Textarea } from "@otterflo/ui/components/textarea";
import { composing } from "@otterflo/ui/lib/composing";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { ItemBody, ItemFooter, ItemSheet } from "@/features/inbox/item-page";
import { Aside, MainAnswer, OtherAnswer, useAnswer } from "@/features/inbox/item-parts";
import type { InboxViewProps } from "@/features/inbox/rows";
import { useMemoryMutation } from "./api";
import { suggestionFrom, suggestionPlace, type MemoryInboxRow } from "./rows";

/** As long as a fact may be. */
const MAX_LENGTH = 280;

/*
 * A fact that waits for someone's yes before agents know it: its words, which can be put right first,
 * what it replaces and where it came from. Add (⌘↵) or Not now (⌘⌫).
 */
export function MemoryView({ item: { item }, line, onAnswered }: InboxViewProps<MemoryInboxRow>) {
  const { workspace } = useActiveWorkspace();
  const [text, setText] = useState(item.text);
  const { answer, answering, state } = useAnswer(onAnswered);
  const words = text.trim();
  const suggest = useMemoryMutation(workspace.id, (client, edited: { text?: string }) => client.addSuggestion(workspace.id, item.id, edited));
  const dismiss = useMemoryMutation(workspace.id, (client, id: string) => client.dismissSuggestion(workspace.id, id));
  const add = () =>
    void answer(
      "add",
      async () => {
        await suggest.mutateAsync(words === item.text ? {} : { text: words });
        toast.success(`Added to ${suggestionPlace(item)}'s memory`, { description: "Agents working there use it from their next start." });
      },
      { failed: (error) => (isApiError(error, "conflict") ? "It changed since this was suggested" : "Couldn't add it") },
    );
  const notNow = () => void answer("not now", () => dismiss.mutateAsync(item.id), { failed: "Couldn't answer it" });

  return (
    <ItemBody title={line.title} detail={[`${line.from} suggests it`, suggestionFrom(item)].filter(Boolean).join(" · ")}>
      <ItemSheet>
        <Textarea
          dir="auto"
          aria-label="What Otterflo should remember"
          value={text}
          maxLength={MAX_LENGTH}
          disabled={answering !== null}
          onChange={(event) => setText(event.target.value.replace(/\s*\n\s*/g, " "))}
          // A fact is one line. ⌘↵ adds it.
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && !composing(event.nativeEvent)) event.preventDefault();
          }}
          className="min-h-0 px-3 py-2.5 text-base leading-[26px]"
        />
        {item.reason ? <Aside>{item.reason}</Aside> : null}
        {item.replaces ? <Aside>It replaces: {item.replacesText ?? "an earlier fact"}</Aside> : null}
        <ItemFooter note="Put the words right first, if you like. The first answer counts.">
          <MainAnswer {...state("add")} disabled={!words || state("add").disabled} onClick={add}>
            Add
          </MainAnswer>
          <OtherAnswer variant="ghost" shortcut="mod+backspace" {...state("not now")} onClick={notNow}>
            Not now
          </OtherAnswer>
        </ItemFooter>
      </ItemSheet>
    </ItemBody>
  );
}
