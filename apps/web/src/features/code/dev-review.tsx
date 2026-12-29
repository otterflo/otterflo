import { useMemo, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { PopoverTrigger } from "@otterflo/ui/components/popover";
import type { DiffAnchor, DiffFile, DiffLayout } from "@/features/diff";
import { ALEX, BRANCH_SET, COMMITS, rateLimitLine, SAM, TURN_INFO, TURN_SET, UNDO_CONFLICT, UNDO_DONE } from "@/features/github/changes/fixtures";
import type { TurnInfo } from "@/features/github/changes/types";
import { GithubNote } from "@/features/github/github-note";
import { DraftsProvider, PullScope, useDrafts } from "@/features/github/pull/context";
import { NOW, PAGE_READY, THREAD_LINE_39, THREAD_RESOLVED, WHERE } from "@/features/github/pull/fixtures";
import type { PullThreads } from "@/features/github/pull/types";
import { Panel } from "./change-buttons";
import { usePull } from "./change-page";
import { CommitBar, ReviewPlace, TurnBar } from "./review-page";
import { turnParam, type TurnPick } from "./address";
import { branchCommit } from "./review-reads";
import { ReviewView, type ReviewFiles, type ReviewScope } from "./review-view";
import { useAnnotations } from "./threads";

/*
 * The review page on made-up data, live to click: `/dev/code?show=review&scope=turns`. With `state=` a list
 * that is still read, code that couldn't be, nothing to show, or hundreds of files.
 */

const WHERE_318 = { ...WHERE };
const THREADS: PullThreads = { threads: [{ ...THREAD_LINE_39, anchor: { path: "src/middleware/rate-limit.ts", side: "RIGHT", line: 21 } }, { ...THREAD_RESOLVED, anchor: { path: "src/middleware/rate-limit.ts", side: "RIGHT", line: 2 } }], drafts: [] };
const TURNS: TurnInfo[] = [
  { ...TURN_INFO, runId: "run-3", title: "Say in the guide what Retry-After holds, and that it is always whole seconds", person: SAM, canUndo: { allowed: false, mode: null, reason: "Only Sam Taylor can undo their run's changes." } },
  { ...TURN_INFO, person: ALEX },
  { ...TURN_INFO, runId: "run-1b", title: "Round the seconds up", undo: UNDO_CONFLICT },
  { ...TURN_INFO, runId: "run-0", title: "Start on the rate limiter", undo: UNDO_DONE },
];
const context = async (_file: DiffFile, _side: "LEFT" | "RIGHT", from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => rateLimitLine(from + i));
const itself = async (file: DiffFile) => file;
const nothing = () => undefined;

export function ReviewScene({ many }: { many: () => DiffFile[] }) {
  const { api, page, drafts } = usePull(WHERE_318);
  if (!page.data) return null;
  return (
    <PullScope value={{ api, where: WHERE_318, page: PAGE_READY, now: NOW }}>
      <DraftsProvider drafts={drafts}>
        <Drawn many={many} />
      </DraftsProvider>
    </PullScope>
  );
}

function Drawn({ many }: { many: () => DiffFile[] }) {
  const query = new URLSearchParams(window.location.search);
  const state = query.get("state");
  const drafts = useDrafts();
  const annotations = useAnnotations(THREADS);
  const [scope, setScope] = useState<ReviewScope>((query.get("scope") as ReviewScope | null) ?? "all");
  const [layout, setLayout] = useState<DiffLayout>(query.has("split") ? "split" : "unified");
  const [active, setActive] = useState<string | null>(null);
  const [viewed, setViewed] = useState(BRANCH_SET.viewer.viewed);
  const [turn, setTurn] = useState<TurnPick>({ runId: query.get("turn") ?? "run-1", turn: 1 });
  const [sha, setSha] = useState(COMMITS[0]!.sha);
  const [open, setOpen] = useState(false);
  const hundreds = useMemo(() => (state === "many" ? many() : null), [state, many]);
  const info = TURNS.find((each) => turnParam(each) === turnParam(turn)) ?? TURNS[1]!;
  const files: ReviewFiles | null =
    state === "loading" || state === "failed"
      ? null
      : state === "empty" && scope === "all"
        ? { files: [], moreFiles: 0 }
        : state === "empty"
          ? null
          : scope === "all"
            ? { files: hundreds ?? BRANCH_SET.files, moreFiles: hundreds ? 40 : 0, viewed, newToYou: new Set(BRANCH_SET.viewer.newToYou) }
            : { files: TURN_SET.files, moreFiles: 0 };
  return (
    <ReviewPlace
      title={query.has("long") ? "Return Retry-After on every rate-limited response, for the public API, the internal one and the two that partners still use" : "Return Retry-After when a request is limited"}
      back={<a href="/dev/code?show=change&state=ready" />}
      actions={
        <Panel kind="review" open={open} onOpen={setOpen}>
          <PopoverTrigger render={<Button shortcut="mod+enter" />}>{drafts.count > 0 ? `Review · ${drafts.count}` : "Review"}</PopoverTrigger>
        </Panel>
      }
    >
      <ReviewView
        scope={scope}
        onScope={setScope}
        withTurns={state !== "stranger"}
        layout={layout}
        onLayout={setLayout}
        files={{ data: files, error: state === "failed" ? "GitHub didn't answer in time." : null, retry: nothing }}
        active={active}
        onActive={setActive}
        turns={{ data: state === "empty" ? [] : TURNS, error: null, retry: nothing }}
        turn={turn}
        onTurn={setTurn}
        commits={{ data: state === "empty" ? { list: [], total: 0 } : { list: COMMITS.map(branchCommit), total: 12 }, error: state === "failed" ? "GitHub didn't answer in time." : null, retry: nothing }}
        commit={sha}
        onCommit={setSha}
        viewerId={ALEX.userId}
        now={NOW}
        annotations={scope === "all" ? annotations : undefined}
        onToggleViewed={scope === "all" ? (path, next) => setViewed((before) => ({ ...before, [path]: { viewed: next, stale: false } })) : undefined}
        onAddComment={scope === "all" ? (anchor: DiffAnchor) => drafts.start(anchor) : undefined}
        loadContext={context}
        loadFile={itself}
        bar={
          !files || files.files.length === 0 ? null : scope === "turns" ? (
            <TurnBar info={info} set={{ ...TURN_SET, turn: info, pushed: info.runId !== "run-3" }} viewerId={ALEX.userId} />
          ) : scope === "commits" ? (
            <CommitBar commit={COMMITS.find((each) => each.sha === sha) ?? null} repo="acme/api" pushed={COMMITS.find((each) => each.sha === sha)?.pushed ?? true} />
          ) : state === "moved-on" ? (
            <GithubNote message="More was changed since, and isn't on GitHub yet." className="px-6 pt-3">
              <Button variant="ghost" size="sm" onClick={() => setScope("turns")}>
                Show it by turn
              </Button>
            </GithubNote>
          ) : null
        }
      />
    </ReviewPlace>
  );
}
