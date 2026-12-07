import { useState, type ReactNode } from "react";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { KeepBar } from "@otterflo/ui/components/keep-bar";
import { SEA_SIZES, type SeaSize } from "@otterflo/ui/lib/halftone-sea";
import { Sheet, SheetContent } from "@otterflo/ui/components/sheet";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import type { TreeNode } from "@/lib/tree/tree-state";
import { applyRunEvents, emptyRunState, withRun, type RunState } from "@/features/chats/run-state";
import { parseRunEvent, type Run, type RunEvent } from "@/features/chats/run-types";
import { RunView } from "@/features/chats/run-view";
import { FixWithAgentView } from "@/features/fixes/fix-with-agent";
import { BoardPair, Specimen, Stage } from "@/routes/dev/gallery-kit";
import type { ActiveRunEntry } from "./api";
import { KeepAllFiles } from "./keep-all-files";
import { WaitingLine } from "./run-bits";
import { endTitle, type RunEndNotice } from "./run-end";
import { RunEndToastView } from "./run-end-toast";
import { rememberRunName } from "./run-names";
import { RunSheetPanel, RunSheetReviewFooter, runSheetModel, StopRunButton } from "./run-sheet";
import { runningRow, runningSummary, type RunningRow } from "./running";
import { RunningItemView, RunningPopoverView } from "./running-popover";
import { groupReviewFiles, type ReviewFile } from "./to-review";

/*
 * Development only (`/dev/running`, registered only in dev builds): the activity bar's Running
 * item, its popover (empty, working, waiting, many, with To review), the run sheet (working,
 * ended fixed, ended unfixed), the end-of-run toast, a file's Keep bar with Keep all, and the
 * halftone sea at every size (working, done, with progress), with
 * made-up runs, light and dark, for review and screenshots. The screens read the API.
 */

const NOW = Date.parse("2026-12-03T10:00:00.000Z");
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();
const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const SAM = { userId: "u-sam", name: "Sam Taylor" };
const OTTERFLO = { id: "otterflo", name: "Otterflo" };
const CLAUDE = { id: "claude-code", name: "Claude Code" };
const AD_PATH = "/Marketing/Spring launch/Designs/Instagram feed ad 4:5.html";

const ACTIVE: ActiveWorkspace = {
  me: { user: { id: ALEX.userId, name: ALEX.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-gallery" },
  workspace: { id: "ws-gallery", name: "Acme", slug: "acme", role: "member" },
};

const entry = (overrides: Partial<ActiveRunEntry> & Pick<ActiveRunEntry, "id" | "kind" | "title">): ActiveRunEntry => ({
  target: {},
  status: "running",
  waiting: null,
  currentStep: null,
  place: { kind: "cloud", name: "Otterflo cloud" },
  startedAt: ago(90),
  costUsd: 0.04,
  agent: OTTERFLO,
  startedBy: ALEX,
  canStop: true,
  helpers: null,
  ...overrides,
});

const FIX = entry({ id: "run-fix", kind: "fix", title: "Fixing Instagram feed ad 4:5.html", target: { path: AD_PATH }, currentStep: "Recolor 110 layers to the brand palette", startedAt: ago(48), costUsd: 0.02 });
const TASK = entry({
  id: "run-task",
  kind: "task",
  title: "Draft launch emails",
  target: { taskId: "MKT-12" },
  agent: CLAUDE,
  place: { kind: "mac", name: "Alex's MacBook Pro" },
  currentStep: "Write /Marketing/Spring launch/emails.md",
  startedAt: ago(6 * 60),
  costUsd: 0.74,
});
const WAITING = entry({
  id: "run-chat",
  kind: "chat",
  title: "Summarize Q4 pipeline",
  target: { chatId: "chat-1" },
  status: "waiting_approval",
  waiting: { kind: "approval", label: "Save pipeline-summary.md" },
  currentStep: "Save pipeline-summary.md",
  startedAt: ago(3 * 60),
  costUsd: 0.11,
});
const ROUTINE = entry({
  id: "run-routine",
  kind: "routine",
  title: "Monday metrics",
  target: { routineId: "routine-1", chatId: "chat-2" },
  place: { kind: "server", name: "Acme build server" },
  currentStep: "Query Sales pipeline",
  startedAt: ago(12 * 60),
  costUsd: 1.32,
  startedBy: SAM,
  canStop: false,
});
const QUEUED = entry({ id: "run-queued", kind: "task", title: "Clean up the partner list", target: { taskId: "SAL-4" }, status: "queued", startedAt: ago(20), costUsd: null, agent: CLAUDE, startedBy: SAM, canStop: false });

const rowsOf = (entries: ActiveRunEntry[]): RunningRow[] =>
  entries.map((each) => runningRow(each, null, ALEX.userId)).filter((row): row is RunningRow => row !== null);

const node = (id: string, path: string, runId: string | null, agent = OTTERFLO, version = 4): TreeNode => ({
  id,
  parentId: "folder",
  rootId: "root",
  kind: "file",
  name: path.split("/").at(-1)!,
  path,
  version,
  mediaType: path.endsWith(".md") ? "text/markdown" : path.endsWith(".html") ? "text/html" : "application/json",
  updatedAt: ago(30),
  updatedBy: { userId: ALEX.userId, name: ALEX.name, agent, runId },
});
const reviewFile = (tree: TreeNode): ReviewFile => ({
  nodeId: tree.id,
  node: tree,
  name: tree.name,
  path: tree.path,
  version: tree.version ?? 1,
  agent: tree.updatedBy.agent!,
  runId: tree.updatedBy.runId ?? null,
  device: null,
  updatedAt: tree.updatedAt,
});
const FIX_FILES = [reviewFile(node("n-ad", AD_PATH, "run-fixed"))];
const TASK_FILES = [
  reviewFile(node("n-emails", "/Marketing/Spring launch/emails.md", "run-done", CLAUDE)),
  reviewFile(node("n-subjects", "/Marketing/Spring launch/subject lines.md", "run-done", CLAUDE)),
  reviewFile(node("n-plan", "/Marketing/Spring launch/project.md", "run-done", CLAUDE)),
];
rememberRunName("run-fixed", { title: "Fixing Instagram feed ad 4:5", kind: "fix" });
rememberRunName("run-done", { title: "MKT-12 Draft launch emails", kind: "task" });
const GROUPS = groupReviewFiles([...FIX_FILES, ...TASK_FILES]);

// A fix run, from made-up events -------------------------------------------------------------------

const fixRun = (status: Run["status"], extra: Partial<Run> = {}): Run => ({
  id: "run-fixed",
  workspaceId: "ws-gallery",
  kind: "fix",
  chatId: null,
  taskId: null,
  agent: { ...OTTERFLO, harness: "otterflo" },
  model: { provider: "anthropic", id: "claude-haiku-5-5" },
  startedBy: ALEX,
  status,
  mode: "accept_edits",
  budget: { maxCostCents: 100, maxMinutes: 2 },
  usage: { inputTokens: 18_400, outputTokens: 2_100, costCents: 3.1 },
  sandbox: null,
  summary: null,
  error: null,
  changedFiles: [],
  conflicts: [],
  contentHidden: false,
  createdAt: ago(70),
  startedAt: ago(68),
  finishedAt: null,
  path: AD_PATH,
  location: { where: "cloud", kind: "cloud", name: "Otterflo cloud", billing: { model: "keys", compute: "otterflo" } },
  ...extra,
});

/** The run after its events, then as the store reads it again once it ended (its finish time comes with it). */
function stateOf(run: Run, raw: Array<[string, Record<string, unknown>]>): RunState {
  const events = raw.map(([type, data], index) => parseRunEvent(type, { seq: index + 1, ...data })).filter((event): event is RunEvent => event !== null);
  const state = applyRunEvents({ ...emptyRunState(run.id), run, status: run.status }, events);
  return run.finishedAt ? withRun(state, run) : state;
}

const WORKING_EVENTS: Array<[string, Record<string, unknown>]> = [
  ["run.started", { run: fixRun("running") }],
  ["message.completed", { text: "The ad uses 110 colors outside the Acme kit. I'll map each to the nearest brand color." }],
  ["step.started", { stepId: "s1", tool: { name: "read_file", server: "otterflo" }, title: "Read Instagram feed ad 4:5.html" }],
  ["step.finished", { stepId: "s1", status: "ok", summary: "412 lines" }],
  ["step.started", { stepId: "s2", tool: { name: "read_file", server: "otterflo" }, title: "Read the Acme brand kit" }],
  ["step.finished", { stepId: "s2", status: "ok", summary: "6 colors, 2 fonts" }],
  ["step.started", { stepId: "s3", tool: { name: "write_file", server: "otterflo" }, title: "Recolor 110 layers to the brand palette" }],
];
const WORKING = stateOf(fixRun("running"), WORKING_EVENTS);
const FIXED = stateOf(fixRun("finished", { finishedAt: ago(5), changedFiles: [AD_PATH] }), [
  ...WORKING_EVENTS,
  ["step.finished", { stepId: "s3", status: "ok", summary: "Saved version 4" }],
  ["message.completed", { text: "Every layer now uses one of the kit's six colors. The checks pass." }],
  ["run.finished", { status: "finished", summary: "Recolored 110 layers to the brand palette.", usage: { inputTokens: 18_400, outputTokens: 2_100, costCents: 3.1 }, changedFiles: [AD_PATH], conflicts: [] }],
]);
const UNFIXED_SENTENCE = "Two layers use a photo's own colors, and I can't tell which brand color you meant for them, so I left the file as it is.";
/** A run's words with the Markdown agents use: a workspace file's link, an outside page and code. */
const LINKED_SENTENCE =
  "I can't tell which **brand color** [Brand colors.md](/w/acme/files/brand-colors-0b1c4f6e7a2d4c8e9f0a1b2c3d4e5f60) means for `#D63695`, so I left it. See [the guide](https://acme.example/brand).";
const UNFIXED = stateOf(fixRun("finished", { finishedAt: ago(5) }), [
  ...WORKING_EVENTS.slice(0, 6),
  ["message.completed", { text: UNFIXED_SENTENCE }],
  ["run.finished", { status: "finished", summary: UNFIXED_SENTENCE, usage: { inputTokens: 9_200, outputTokens: 640, costCents: 1.2 }, changedFiles: [], conflicts: [] }],
]);

function Popover({ children }: { children: ReactNode }) {
  return <div className="w-[400px] rounded-xl border border-foreground/10 bg-popover text-sm text-popover-foreground shadow-popover">{children}</div>;
}

function PopoverState({ rows, groups }: { rows: RunningRow[]; groups: typeof GROUPS }) {
  return (
    <Popover>
      <RunningPopoverView rows={rows} groups={groups} now={NOW} onOpen={() => {}} onStop={() => {}} onKeepAll={() => {}} onRewindAll={() => {}} onOpenFile={() => {}} />
    </Popover>
  );
}

function ItemBoard() {
  const working = rowsOf([FIX, TASK]);
  const waiting = rowsOf([WAITING, FIX]);
  return (
    <div className="flex items-end gap-6">
      {[
        { label: "Nothing (hidden)", summary: runningSummary([], 0) },
        { label: "Review only", summary: runningSummary([], 4) },
        { label: "Working", summary: runningSummary(working, 0) },
        { label: "Waiting", summary: runningSummary(waiting, 0) },
        { label: "+4 to review", summary: runningSummary(working, 4) },
        { label: "Many", summary: { running: 128, waiting: 0, toReview: 0 } },
        { label: "Open", summary: runningSummary(waiting, 4), open: true },
      ].map((one) => (
        <Specimen key={one.label} label={one.label}>
          <div className="flex w-[60px] justify-center rounded-lg bg-sidebar py-2">
            <RunningItemView summary={one.summary} open={one.open} />
          </div>
        </Specimen>
      ))}
    </div>
  );
}

function PopoverBoard() {
  return (
    <div className="flex flex-col gap-6">
      <Specimen label="Empty">
        <PopoverState rows={[]} groups={[]} />
      </Specimen>
      <Specimen label="Working">
        <PopoverState rows={rowsOf([FIX, TASK])} groups={[]} />
      </Specimen>
      <Specimen label="Waiting for you">
        <PopoverState rows={rowsOf([WAITING, FIX])} groups={GROUPS.slice(0, 1)} />
      </Specimen>
      <Specimen label="Many, with changes to review">
        <PopoverState rows={rowsOf([WAITING, FIX, TASK, ROUTINE, QUEUED])} groups={GROUPS} />
      </Specimen>
    </div>
  );
}

function SheetState({ state, files = [] }: { state: RunState; files?: ReviewFile[] }) {
  const model = runSheetModel({ target: { runId: state.runId, path: AD_PATH }, state, entry: null, viewerId: ALEX.userId, now: NOW });
  return (
    <Stage height={620}>
      <Sheet open modal={false}>
        <SheetContent side="right" className="data-[side=right]:w-[440px]" showCloseButton>
          <RunSheetPanel
            model={model}
            body={
              <RunView
                runId={state.runId}
                state={state}
                replies={[]}
                fallbackAgent={OTTERFLO}
                workspaceId="ws-gallery"
                viewerId={ALEX.userId}
                live={false}
                denyingId={null}
                onDenyingChange={() => {}}
                openPath={() => {}}
              />
            }
            footer={
              model.outcome === "working" ? (
                <>
                  <span />
                  <StopButton />
                </>
              ) : (
                <RunSheetReviewFooter files={files} onKeepAll={() => {}} onRewindAll={() => {}} links={<span className="text-xs text-muted-foreground">Nothing changed</span>} />
              )
            }
          />
        </SheetContent>
      </Sheet>
    </Stage>
  );
}

function StopButton() {
  const [stopping, setStopping] = useState(false);
  return <StopRunButton stopping={stopping} onStop={() => setStopping(true)} />;
}

function SheetBoard() {
  return (
    <div className="flex flex-col gap-6">
      <Specimen label="Working">
        <SheetState state={WORKING} />
      </Specimen>
      <Specimen label="Ended, fixed: its change waits for Keep">
        <SheetState state={FIXED} files={FIX_FILES} />
      </Specimen>
      <Specimen label="Ended, couldn't fix it">
        <SheetState state={UNFIXED} />
      </Specimen>
    </div>
  );
}

const notice = (outcome: RunEndNotice["outcome"], reason: string | null = null): RunEndNotice => {
  const run = { kind: "fix" as const, title: "Fixing Instagram feed ad 4:5", path: AD_PATH, taskId: null, agentName: "Otterflo" };
  return { runId: "run-fixed", kind: "fix", outcome, title: endTitle(run, outcome), reason, agentName: "Otterflo", changedFiles: outcome === "fixed" ? [AD_PATH] : [], chatId: null, taskId: null, path: AD_PATH, runTitle: run.title };
};

function Toast({ children }: { children: ReactNode }) {
  return <div className="flex w-[360px] items-center gap-2.5 rounded-xl bg-popover py-3 pr-2.5 pl-3 text-sm text-popover-foreground shadow-toast">{children}</div>;
}

function EndBoard() {
  const taskNotice: RunEndNotice = {
    ...notice("finished"),
    runId: "run-done",
    kind: "task",
    title: endTitle({ kind: "task", title: "Draft launch emails", taskId: "MKT-12", agentName: "Claude Code" }, "finished"),
    path: null,
    taskId: "MKT-12",
  };
  return (
    <div className="flex flex-col gap-6">
      <Specimen label="Fixed, its change waits">
        <Toast>
          <RunEndToastView notice={notice("fixed")} waiting={FIX_FILES} onOpen={() => {}} onKeepAll={() => {}} onRewindAll={() => {}} />
        </Toast>
      </Specimen>
      <Specimen label="Couldn't fix it">
        <Toast>
          <RunEndToastView notice={notice("unfixed", UNFIXED_SENTENCE)} waiting={[]} onOpen={() => {}} onKeepAll={() => {}} onRewindAll={() => {}} />
        </Toast>
      </Specimen>
      <Specimen label="Its words link a file and a page: links, not markup">
        <Toast>
          <RunEndToastView notice={notice("unfixed", LINKED_SENTENCE)} waiting={[]} onOpen={() => {}} onKeepAll={() => {}} onRewindAll={() => {}} onGo={() => {}} />
        </Toast>
      </Specimen>
      <Specimen label="A task run that changed three files">
        <Toast>
          <RunEndToastView notice={taskNotice} waiting={TASK_FILES} onOpen={() => {}} onKeepAll={() => {}} onRewindAll={() => {}} />
        </Toast>
      </Specimen>
    </div>
  );
}

function FileBoard() {
  const group = GROUPS.find((each) => each.runId === "run-done")!;
  return (
    <div className="flex flex-col gap-6">
      <Specimen label="The fix bar while the run goes: it opens the run">
        <div className="flex items-center gap-2">
          <FixWithAgentView state={{ phase: "idle" }} onFix={() => {}} variant="ghost" size="sm" />
          <FixWithAgentView state={{ phase: "fixing", runId: "run-fixed" }} onFix={() => {}} onOpenRun={() => {}} variant="ghost" size="sm" />
        </div>
      </Specimen>
      <Specimen label="A file's Keep bar, when the same run changed other files">
        <KeepBar
          count={3}
          onPrevious={() => {}}
          onNext={() => {}}
          onRewind={() => {}}
          onKeep={() => {}}
          extra={<KeepAllFiles group={group} currentId="n-emails" onKeepAll={() => {}} onOpenFile={() => {}} />}
        />
      </Specimen>
    </div>
  );
}

/** The halftone sea at every size, working and done, and with the tide at its steps. */
function SeaBoard() {
  const sizes: SeaSize[] = ["glyph", "icon", "row", "header", "frame"];
  return (
    <div className="flex flex-col gap-6">
      {(["working", "done"] as const).map((state) => (
        <Specimen key={state} label={state === "working" ? "Working: indigo, moving" : "Done: flat, still, gray"}>
          <div className="flex items-end gap-6">
            {sizes.map((size) => (
              <div key={size} className="flex flex-col items-start gap-1.5 text-xs text-muted-foreground">
                <HalftoneSea state={state} size={size} />
                {size}, {SEA_SIZES[size].width}×{SEA_SIZES[size].height}
              </div>
            ))}
          </div>
        </Specimen>
      ))}
      <Specimen label="With progress: the tide rises with real steps (frame size, 0, ¼, ½, ¾, all)">
        <div className="flex items-end gap-4">
          {[0, 0.25, 0.5, 0.75, 1].map((progress) => (
            <HalftoneSea key={progress} state="working" size="frame" progress={progress} label={`${Math.round(progress * 100)}% done`} />
          ))}
        </div>
      </Specimen>
      <Specimen label="Waiting for you: the sea stays, the words turn amber">
        <span className="flex items-center gap-1.5">
          <HalftoneSea state="working" size="row" />
          <WaitingLine label="Save pipeline-summary.md" dot={false} />
        </span>
      </Specimen>
    </div>
  );
}

export function RunningGallery() {
  return (
    <ActiveWorkspaceContext value={ACTIVE}>
      <div className="min-h-svh bg-muted/40 px-8 py-8">
        <div className="mx-auto flex max-w-[1080px] flex-col gap-10">
          <h1 className="text-lg font-semibold">Running, the run sheet and Keep all: every state</h1>
          <div data-shot="item">
            <BoardPair
              id="item"
              number="01"
              title="The Running item: one badge, the runs at work, amber when one waits for you (to review shows in the popover only)"
              board={ItemBoard}
            />
          </div>
          <div data-shot="popover">
            <BoardPair id="popover" number="02" title="The Running popover" board={PopoverBoard} />
          </div>
          <div data-shot="sheet">
            <BoardPair id="sheet" number="03" title="The run sheet" board={SheetBoard} />
          </div>
          <div data-shot="toast">
            <BoardPair id="toast" number="04" title="When a run ends" board={EndBoard} />
          </div>
          <div data-shot="file">
            <BoardPair id="file" number="05" title="In the file: the fix bar and Keep all" board={FileBoard} />
          </div>
          <div data-shot="sea">
            <BoardPair id="sea" number="06" title="The halftone sea: an agent is working" board={SeaBoard} />
          </div>
        </div>
      </div>
    </ActiveWorkspaceContext>
  );
}
