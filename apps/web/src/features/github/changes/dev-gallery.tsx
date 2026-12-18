import { useMemo, useState, type ReactNode } from "react";
import { createElement } from "react";
import type { DiffFile } from "@otterflo/diff";
import { DiffView, type DiffAnnotation } from "@/features/diff";
import { TurnBranchStrip } from "../chat-branches";
import type { ChatBranch } from "../types";
import { ChangesPanelView, type PanelScope } from "./changes-panel";
import { CodeTabScreen, type CodeScope } from "./code-tab";
import { ALEX, BRANCH_SET, CHAT_BRANCH, COMMITS, SAM, TASK_BRANCH, TURN_INFO, TURN_REPO, TURN_SET, UNDO_CONFLICT, UNDO_DONE } from "./fixtures";
import { TurnChangesCard } from "./turn-changes-card";
import type { TurnInfo } from "./types";

/*
 * Development only (`/dev/github`): boards G1 and G2 with made-up changes (./fixtures.ts), every
 * state of the summary card and its strip, the changes panel and the task's Code tab, live to
 * click, and DiffView with a thread the way the pull request page (G3) will draw one.
 */

const loaded = <T,>(data: T | null) => ({ data, error: null, retry: () => undefined });

/** Lines for "Show N more lines": made up, numbered, so a gallery can open every gap. */
const fakeContext = async (_file: DiffFile, _side: "LEFT" | "RIGHT", from: number, to: number) =>
  Array.from({ length: Math.min(to, from + 60) - from + 1 }, (_, i) => `  // line ${from + i}`);

function Shot({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section data-shot={id} className="flex flex-col gap-3 rounded-xl border border-border bg-background p-5">
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

const CARDS: Array<{ id: string; title: string; branch: ChatBranch | null; undo?: typeof UNDO_DONE; many?: boolean }> = [
  { id: "g1-card-pushed", title: "Pushed, checks running", branch: CHAT_BRANCH },
  { id: "g1-card-waiting", title: "Not pushed, waiting for your OK", branch: { ...CHAT_BRANCH, pushedAt: null, pushedSha: null, waitingPush: true, headChecks: null } },
  { id: "g1-card-pull", title: "With its pull request", branch: { ...CHAT_BRANCH, pullRequest: { number: 318, url: "https://github.com/acme/api/pull/318", title: "Retry-After", state: "open", draft: false, checks: "passing" } } },
  { id: "g1-card-undone", title: "Undone after the push", branch: CHAT_BRANCH, undo: UNDO_DONE },
  { id: "g1-card-conflict", title: "Couldn't undo", branch: CHAT_BRANCH, undo: UNDO_CONFLICT },
  { id: "g1-card-many", title: "Many files", branch: null, many: true },
];

export function ChangesGallery() {
  const [selected, setSelected] = useState<string | null>("src/middleware/rate-limit.ts");
  return (
    <>
      {CARDS.map((card) => {
        const repo = card.many
          ? {
              ...TURN_REPO,
              files: Array.from({ length: 12 }, (_, i) => ({ path: `src/routes/route-${i + 1}.ts`, oldPath: null, status: "modified" as const, additions: i + 2, deletions: i % 3, binary: false, generated: false })),
              moreFiles: { count: 4, additions: 40, deletions: 2 },
              stats: { files: 16, additions: 140, deletions: 14 },
            }
          : { ...TURN_REPO, undo: card.undo ?? null };
        return (
          <Shot key={card.id} id={card.id} title={`G1 · The turn's changes: ${card.title}`}>
            <div className="w-[452px]">
              <TurnChangesCard
                repo={repo}
                runId="run-1"
                turn={1}
                canAct
                selectedPath={card.id === "g1-card-pushed" ? selected : null}
                onOpenFile={(path) => setSelected(path)}
                strip={card.branch ? <TurnBranchStrip branch={card.branch} canAct onOpen={() => undefined} onOpenPull={() => undefined} /> : null}
              />
            </div>
          </Shot>
        );
      })}
      <Shot id="g1-panel" title="G1 · The changes panel">
        <div className="flex h-[640px] w-[600px] overflow-hidden rounded-lg border border-border">
          <LivePanel />
        </div>
      </Shot>
      <Shot id="g2-code" title="G2 · The task's Code tab">
        <div className="flex h-[720px] w-[1100px] overflow-hidden rounded-lg border border-border">
          <LiveCodeTab />
        </div>
      </Shot>
      <Shot id="g3-diff" title="DiffView with a thread, as the pull request page draws one (G3)">
        <div className="flex h-[520px] w-[760px] overflow-hidden rounded-lg border border-border">
          <ThreadedDiff />
        </div>
      </Shot>
    </>
  );
}

function LivePanel() {
  const [scope, setScope] = useState<PanelScope>("turn");
  const [layout, setLayout] = useState<"unified" | "split">("unified");
  const [active, setActive] = useState<string | null>(null);
  const [sha, setSha] = useState<string | null>(null);
  const set = scope === "turn" ? TURN_SET : scope === "branch" ? { ...BRANCH_SET, pushed: false } : sha ? { ...TURN_SET, scope: "commit" as const } : null;
  return (
    <ChangesPanelView
      scope={scope}
      onScope={(next) => {
        setScope(next);
        setSha(null);
      }}
      layout={layout}
      onLayout={setLayout}
      repos={[TURN_REPO, { ...TURN_REPO, mountId: "m-web", repo: "acme/web" }]}
      mountId={TURN_REPO.mountId}
      onPickRepo={() => undefined}
      target={{ runId: "run-1", turn: 1, mountId: TURN_REPO.mountId, repo: "acme/api", branch: TURN_REPO.branch, files: 3 }}
      ability={TURN_INFO.canUndo}
      undo={null}
      othersRun={false}
      isPerson
      run={{ data: null, error: null, retry: () => undefined, pending: false }}
      noConversation={false}
      set={set ? loaded(set) : null}
      commits={scope === "commits" && !sha ? loaded({ commits: COMMITS, total: 3, pushed: true, source: "mirror" }) : null}
      sha={sha}
      onSha={setSha}
      commitSubject={COMMITS.find((commit) => commit.sha === sha)?.subject ?? null}
      active={active}
      onActive={setActive}
      loadContext={fakeContext}
      onClose={() => undefined}
    />
  );
}

function LiveCodeTab() {
  const [scope, setScope] = useState<CodeScope>("branch");
  const [layout, setLayout] = useState<"unified" | "split">("unified");
  const [active, setActive] = useState<string | null>(null);
  const [viewed, setViewed] = useState(BRANCH_SET.viewer.viewed);
  const [sha, setSha] = useState<string | null>(null);
  const turns: TurnInfo[] = useMemo(
    () => [
      { ...TURN_INFO, runId: "run-2", title: "Document Retry-After in the rate limit guide", person: SAM, canUndo: { allowed: false, mode: null, reason: "Only Sam Taylor can undo their run's changes." } },
      { ...TURN_INFO, person: ALEX },
      { ...TURN_INFO, runId: "run-0", title: "Start on the rate limiter", undo: UNDO_DONE },
    ],
    [],
  );
  const [picked, setPicked] = useState<{ runId: string; turn: number }>({ runId: "run-1", turn: 1 });
  const turn = turns.find((each) => each.runId === picked.runId) ?? turns[0]!;
  const set =
    scope === "branch"
      ? { ...BRANCH_SET, viewer: { ...BRANCH_SET.viewer, viewed } }
      : scope === "turns"
        ? { ...TURN_SET, turn }
        : { ...TURN_SET, scope: "commit" as const, turn: null, commit: { sha: sha ?? COMMITS[0]!.sha, subject: COMMITS.find((commit) => commit.sha === sha)?.subject ?? COMMITS[0]!.subject, body: null, author: "Sam Taylor", date: null } };
  return (
    <CodeTabScreen
      branch={TASK_BRANCH}
      branches={[TASK_BRANCH]}
      onPickRepo={() => undefined}
      scope={scope}
      onScope={setScope}
      layout={layout}
      onLayout={setLayout}
      set={loaded(set)}
      commits={loaded({ commits: COMMITS, total: 3, pushed: true, source: "mirror" })}
      turns={turns}
      turnsError={null}
      pickedTurn={picked}
      onPickTurn={setPicked}
      commitSha={sha ?? COMMITS[0]!.sha}
      onPickCommit={(next) => {
        setSha(next);
        setScope("commits");
      }}
      active={active}
      onActive={setActive}
      viewerId={ALEX.userId}
      onToggleViewed={(path, next) => setViewed((previous) => ({ ...previous, [path]: { viewed: next, stale: false } }))}
      onOpenPull={() => undefined}
      onFix={() => undefined}
      loadContext={fakeContext}
    />
  );
}

function ThreadedDiff() {
  const [annotations, setAnnotations] = useState<DiffAnnotation[]>([
    {
      id: "thread-1",
      anchor: { path: "src/middleware/rate-limit.ts", side: "RIGHT", line: 21, startSide: "RIGHT", startLine: 20 },
      render: () => createElement("div", { className: "rounded-lg border border-border bg-background p-3 text-sm" }, "Sam Taylor: Should this round up? 0.4s would become 0."),
    },
    {
      id: "thread-old",
      anchor: { path: "src/middleware/rate-limit.ts", side: "RIGHT", line: 2 },
      outdated: true,
      render: () => createElement("div", { className: "rounded-lg border border-border bg-background p-3 text-sm text-muted-foreground" }, "Dana Brooks: Import windowMs too?"),
    },
  ]);
  return (
    <DiffView
      files={TURN_SET.files}
      layout="unified"
      navigation
      annotations={annotations}
      onAddComment={(anchor) =>
        setAnnotations((previous) => [
          ...previous,
          {
            id: `draft-${previous.length}`,
            anchor,
            render: () => createElement("div", { className: "rounded-lg border border-primary bg-background p-3 text-sm text-muted-foreground" }, `Add a comment on line ${anchor.line}${anchor.startLine ? ` (from ${anchor.startLine})` : ""}`),
          },
        ])
      }
      loadContext={fakeContext}
      onToggleViewed={() => undefined}
    />
  );
}
