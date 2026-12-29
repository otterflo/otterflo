import { Skeleton } from "@otterflo/ui/components/skeleton";
import { ChatItemsProvider, ChatMarkdown } from "@/features/chats/chat-markdown";
import { TurnMade } from "@/features/chats/turn-made";
import { useRun } from "@/features/chats/use-runs";
import { Aside } from "./item-parts";

/** The agent's last words and a card for each thing it made or changed, as its chat shows them. */
export function WhatItMade({ runId, mine }: { runId: string; mine: boolean }) {
  const run = useRun(runId);
  const summary = run.endHidden ? null : (run.summary ?? run.run?.summary ?? null);
  const done = run.blocks.flatMap((block) => (block.kind === "done" ? [block.action] : []));
  if (!run.run && !run.hidden && run.stream !== "not_found") {
    return (
      <div aria-label="Loading" className="flex flex-col gap-2.5">
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  }
  if (!summary && !done.length && !run.changedFiles.length) {
    return <Aside>{run.run && !run.hidden && !run.endHidden ? "It ended without a word, and changed no file you can open." : "What the agent wrote there isn't yours to read."}</Aside>;
  }
  return (
    <ChatItemsProvider>
      {summary ? <ChatMarkdown text={summary} size="reading" /> : null}
      <TurnMade runId={runId} done={done} paths={run.changedFiles} files={run.run?.fileChanges?.files ?? []} mine={mine} />
    </ChatItemsProvider>
  );
}
