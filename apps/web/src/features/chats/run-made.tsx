import { Skeleton } from "@otterflo/ui/components/skeleton";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { RunChangesSummary } from "@/features/github/changes/turn-changes-card";
import { TurnMade } from "./turn-made";
import { useRun } from "./use-runs";

/*
 * What a run made or changed, somewhere else than under its answer: a subagent's, where its row opens.
 * The same cards, asked for only once this shows.
 */

const NOTHING: readonly never[] = [];

/** `mine`: the run works for the person reading. */
export function RunMade({ runId, mine }: { runId: string; mine: boolean }) {
  const { me } = useActiveWorkspace();
  const run = useRun(runId);
  const did = run.blocks.flatMap((block) => (block.kind === "done" ? [block.action] : []));
  const inRepos = run.gitChanges?.length ? run.gitChanges : null;
  if (did.length || run.changedFiles.length || inRepos) {
    return (
      <TurnMade runId={runId} done={did} paths={run.changedFiles} files={run.run?.fileChanges?.files ?? NOTHING} mine={mine}>
        {inRepos ? <RunChangesSummary runId={runId} chatId={run.run?.chatId ?? null} events={inRepos} personId={run.run?.startedBy.userId ?? null} viewerId={me.user.id} /> : null}
      </TurnMade>
    );
  }
  if (run.ended || run.hidden || run.stream === "not_found") return <p className="text-[12px] leading-4 text-muted-foreground">You can't open the files it changed</p>;
  return <Skeleton aria-label="Loading what it changed" className="h-[46px] w-full rounded-lg" />;
}
