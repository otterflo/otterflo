import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Input } from "@otterflo/ui/components/input";
import { toast } from "@otterflo/ui/components/sonner";
import { composing } from "@otterflo/ui/lib/composing";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { firstName } from "@/features/chats/format";
import { ItemBody, ItemFooter, ItemSheet } from "@/features/inbox/item-page";
import { Aside, MainAnswer, OtherAnswer, Quote, useAnswer } from "@/features/inbox/item-parts";
import type { InboxViewProps } from "@/features/inbox/rows";
import { instructionKeys, instructionsApi } from "./api";
import { askerLine, diffRows, expiresText, outcomeLine, requestTitle, type InstructionsRow } from "./model";

/** As long as the server takes. */
const MAX_MESSAGE = 500;

/*
 * Instructions that would change: who asks and why, and the change line by line. Approve (⌘↵) or
 * Decline (⌘⌫), with a message to whoever asked if wanted (M). For whoever asked, what became of it.
 */
export function InstructionsView(props: InboxViewProps<InstructionsRow>) {
  return props.item.item.kind === "instructions_outcome" ? <Outcome {...props} /> : <Request {...props} />;
}

function Request({ item: { item }, line, onAnswered }: InboxViewProps<InstructionsRow>) {
  const { workspace } = useActiveWorkspace();
  const client = useQueryClient();
  const { answer, answering, state } = useAnswer(onAnswered);
  const [message, setMessage] = useState<string | null>(null);
  const asker = firstName(item.asker.person.name) || "them";
  const words = message?.trim() || undefined;
  const settled = () => void client.invalidateQueries({ queryKey: instructionKeys.all(workspace.id) });
  const approve = () =>
    void answer(
      "approve",
      async () => {
        const { version } = await instructionsApi.approve(workspace.id, item.id, words);
        toast.success(`Approved ${asker}'s change`, { description: version ? `${requestTitle(item).replace(/^Change (.)/, (_, first: string) => first.toUpperCase())} are at version ${version} now.` : undefined });
      },
      { failed: "Couldn't answer", settled },
    );
  const decline = () => void answer("decline", () => instructionsApi.deny(workspace.id, item.id, words).then(() => void toast(`Declined ${asker}'s change`)), { failed: "Couldn't answer", settled });

  return (
    <ItemBody title={line.title} detail={askerLine(item)}>
      <ItemSheet>
        {item.reason ? (
          <p dir="auto" className="text-base leading-[26px] wrap-anywhere text-foreground">
            {item.reason}
          </p>
        ) : null}
        <Change diff={item.diff} />
        {message === null ? null : (
          <Input
            autoFocus
            dir="auto"
            value={message}
            maxLength={MAX_MESSAGE}
            disabled={answering !== null}
            aria-label={`A message to ${asker}`}
            placeholder={`A message to ${asker}, sent with your answer`}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || composing(event.nativeEvent)) return;
              event.stopPropagation();
              setMessage(null);
            }}
            className="h-9 rounded-[9px] text-sm"
          />
        )}
        <ItemFooter note={`${expiresText(item.expiresAt)} · the first answer counts`}>
          <MainAnswer {...state("approve")} onClick={approve}>
            Approve
          </MainAnswer>
          {message === null ? (
            <OtherAnswer shortcut="m" disabled={answering !== null} onClick={() => setMessage("")}>
              Add a message
            </OtherAnswer>
          ) : null}
          <OtherAnswer variant="ghost" shortcut="mod+backspace" {...state("decline")} onClick={decline}>
            Decline
          </OtherAnswer>
        </ItemFooter>
      </ItemSheet>
    </ItemBody>
  );
}

/** What became of the person's own: approved, declined with a message, or out of time. */
function Outcome({ item: { item }, line, onAnswered }: InboxViewProps<InstructionsRow>) {
  const { workspace } = useActiveWorkspace();
  const client = useQueryClient();
  const { answer, state } = useAnswer(onAnswered);
  const done = () =>
    void answer("done", () => instructionsApi.markDone(workspace.id, [item.id]), {
      failed: "Couldn't mark it done",
      settled: () => void client.invalidateQueries({ queryKey: instructionKeys.inbox(workspace.id) }),
    });
  return (
    <ItemBody title={line.title} detail={line.from}>
      <ItemSheet>
        {item.message ? <Quote>{item.message}</Quote> : <Aside>{outcomeLine(item)}.</Aside>}
        <Change diff={item.diff} />
        <ItemFooter>
          <MainAnswer {...state("done")} onClick={done}>
            Done
          </MainAnswer>
        </ItemFooter>
      </ItemSheet>
    </ItemBody>
  );
}

/** The lines that change, with the ones around them. */
function Change({ diff }: Pick<InstructionsRow["item"], "diff">) {
  return (
    <div role="group" aria-label="The change" className="-mx-3 flex flex-col overflow-hidden rounded-lg text-sm leading-6">
      {diffRows(diff).map((row, index) =>
        row.kind === "skipped" ? (
          <div key={index} className="px-3 text-muted-foreground">
            …
          </div>
        ) : (
          <div key={index} className={cn("flex gap-2 px-3", row.kind === "added" ? "bg-diff-added" : row.kind === "removed" ? "bg-diff-removed" : "text-muted-foreground")}>
            <span aria-hidden className={cn("w-2 shrink-0 select-none", row.kind === "added" ? "text-success" : row.kind === "removed" && "text-destructive")}>
              {row.kind === "added" ? "+" : row.kind === "removed" ? "−" : " "}
            </span>
            {row.kind === "kept" ? null : <span className="sr-only">{row.kind === "added" ? "Added: " : "Removed: "}</span>}
            <span dir="auto" className="min-w-0 wrap-anywhere whitespace-pre-wrap">
              {row.text || " "}
            </span>
          </div>
        ),
      )}
    </div>
  );
}
