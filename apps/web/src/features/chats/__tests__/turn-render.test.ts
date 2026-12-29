import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree } from "@/test/fixtures";
import { applyRunEvents, emptyRunState, withRun, type RunState } from "../run-state";
import { parseRunEvent, type Run, type RunEvent } from "../run-types";
import type { RunViewProps } from "../run-view";
import { SessionContext } from "../session/session-context";
import { SharedChatContext } from "../shared-chat";
import { ALEX, markup, message, SAM, scene } from "./open-chat-fixtures";

/*
 * An agent's turn as it renders (server-side, no browser): its line, its face and name in a chat with
 * other people, what it wrote, how it ended and what of it a reader doesn't see.
 */

const tree = loadTree(emptyTree, fullTree());
vi.mock("@/lib/storage/workspace-storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage/workspace-storage")>()),
  useTreeState: () => tree,
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => undefined,
}));

const { RunView } = await import("../run-view");
const { Turn, TurnHead, TurnWork } = await import("../turn");
const { runPieces, turnSteps } = await import("../work-lines");

type Raw = [string, Record<string, unknown>];

const run = (partial: Partial<Run> = {}): Run =>
  ({
    id: "run-1",
    workspaceId: "ws",
    kind: "chat",
    chatId: "chat-1",
    taskId: null,
    agent: { id: "otterflo", name: "Otterflo", harness: "otterflo" },
    model: { provider: "anthropic", id: "claude-sonnet-5-5" },
    startedBy: ALEX,
    status: "running",
    changedFiles: [],
    conflicts: [],
    summary: null,
    error: null,
    contentHidden: false,
    usage: { inputTokens: 0, outputTokens: 0, costCents: null },
    createdAt: "2026-12-03T10:00:00.000Z",
    startedAt: "2026-12-03T10:00:00.000Z",
    finishedAt: null,
    ...partial,
  }) as Run;

function stateOf(raw: Raw[], fields: Partial<Run> = {}): RunState {
  const held = run(fields);
  const events = [["run.started", { run: held }] as Raw, ...raw].map(([type, data], index) => parseRunEvent(type, { seq: index + 1, ...data })).filter((event): event is RunEvent => event !== null);
  return withRun(applyRunEvents(emptyRunState("run-1"), events), held);
}

const ended = (status: "finished" | "failed" | "stopped"): Partial<Run> => ({ status, finishedAt: "2026-12-03T10:02:05.000Z" });
const finished = (change: Record<string, unknown> = {}): Raw => ["run.finished", { status: "finished", summary: null, usage: null, changedFiles: [], conflicts: [], ...change }];
const failed = (error: string | null, change: Record<string, unknown> = {}): Raw => ["run.failed", { error, summary: null, usage: null, changedFiles: [], conflicts: [], ...change }];
const says = (text: string, messageId = "m-1"): Raw => ["message.completed", { messageId, text }];
const read: Raw[] = [
  ["step.started", { stepId: "s1", tool: { name: "read_file", server: "otterflo" }, title: "Read plan.md" }],
  ["step.finished", { stepId: "s1", status: "ok", summary: "84 lines" }],
];

function draw(state: RunState, { shared = false, viewer = ALEX, ...change }: Partial<RunViewProps> & { shared?: boolean; viewer?: { userId: string; name: string } } = {}): string {
  const at = scene();
  return markup(
    at,
    createElement(
      SharedChatContext,
      { value: { shared, viewerId: viewer.userId, creator: ALEX } },
      createElement(RunView, {
        runId: state.runId,
        state,
        replies: [],
        fallbackAgent: null,
        workspaceId: at.workspaceId,
        viewerId: viewer.userId,
        live: false,
        denyingId: null,
        onDenyingChange: () => undefined,
        openPath: () => undefined,
        ...change,
      }),
    ),
  );
}

/** The markup's words, without what only screen readers hear. */
const wordsOf = (html: string) =>
  html
    .replace(/<span class="sr-only">[^<]*<\/span>/g, "")
    .replace(/<[^>]+>/g, "|")
    .replace(/\|+/g, "|")
    .replace(/&#x27;/g, "'");

describe("an agent's turn", () => {
  const answered = stateOf([...read, says("The plan is ready."), finished()], ended("finished"));

  it("has one line over its answer in a chat of one's own, and no name", () => {
    const html = draw(answered);
    const words = wordsOf(html);
    expect(words).toContain("|Worked for 2 minutes|");
    expect(words.indexOf("Worked for 2 minutes")).toBeLessThan(words.indexOf("The plan is ready."));
    expect(words).not.toContain("|Otterflo|");
    expect(html).not.toContain('data-slot="avatar"');
    // Closed: the steps come with a click, and its tooltip says what they were.
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('data-turn-work=""');
    expect(html).toMatch(/title="Read plan\.md\n/);
  });

  it("stands beside its face and name in a chat with other people", () => {
    const html = draw(answered, { shared: true, viewer: SAM });
    const words = wordsOf(html);
    expect(words).toContain("|Otterflo|Worked for 2 minutes|");
    expect(html).toContain('data-slot="avatar"');
    // Who asked is in the name's tooltip.
    expect(html).toContain('title="Alex Morgan asked"');
  });

  it("names any other agent in its line, in a chat of one's own too", () => {
    const codex = stateOf([says("Done."), finished()], { ...ended("finished"), agent: { id: "codex", name: "Codex", harness: "codex" } });
    expect(wordsOf(draw(codex))).toContain("|Codex worked for 2 minutes|");
    expect(wordsOf(draw(codex, { shared: true }))).toContain("|Codex|Worked for 2 minutes|");
  });

  it("shows its checklist while it works, and folds it away with the steps once it ended", () => {
    const plan: Raw = ["plan.updated", { entries: [{ content: "Read the plan", status: "completed" }, { content: "Write the summary", status: "in_progress" }] }];
    expect(draw(stateOf([plan, ...read]))).toContain('aria-label="Checklist"');
    expect(draw(stateOf([plan, ...read, says("Done."), finished()], ended("finished")))).not.toContain('aria-label="Checklist"');
  });

  it("keeps the line's place while an answered run loads", () => {
    const html = draw(emptyRunState("run-1"), { replies: [message({ id: "m-1", role: "assistant", content: "The plan is ready.", runId: "run-1" })] });
    expect(wordsOf(html)).toContain("|Worked|");
    expect(html).toContain("The plan is ready.");
  });

  it("breaks for a message someone sent while it worked, which is as wide as the chat", () => {
    const sent = message({ id: "m-2", content: "Use the Q4 numbers", author: { userId: SAM.userId, agent: null, name: SAM.name }, runId: "run-1" });
    const state = stateOf([says("Starting."), ["message.delivered", { messageId: "m-2", delivery: "steer", via: "steer", text: "Use the Q4 numbers", author: SAM }], says("Updated.", "m-3"), finished()], ended("finished"));
    const words = wordsOf(draw(state, { shared: true, sent: [sent] }));
    const order = ["|Otterflo|", "Starting.", "Sam Taylor", "Use the Q4 numbers", "|Otterflo|", "Updated."];
    let from = 0;
    for (const word of order) {
      const at = words.indexOf(word, from);
      expect(at, word).toBeGreaterThanOrEqual(from);
      from = at + word.length;
    }
  });
});

describe("how a turn ended", () => {
  it("says so in words when it failed, by whom it was stopped, and why a budget stopped it", () => {
    const why = draw(stateOf([failed("The call to Anthropic failed.")], ended("failed")));
    expect(why).toContain("The call to Anthropic failed.");
    expect(why).toContain("text-destructive");
    const stopped = (by: { userId: string; name: string }) => stateOf([["run.stopped", { by }], finished({ status: "stopped", summary: `Stopped by ${by.name}.` })], ended("stopped"));
    expect(draw(stopped(SAM))).toContain("Stopped by Sam");
    expect(draw(stopped(ALEX))).toContain("Stopped by you");
    // A stop is nobody's failure: never red.
    expect(draw(stopped(SAM))).not.toContain("text-destructive");
    expect(draw(stateOf([finished({ status: "stopped", summary: "Stopped: it reached its limit of $5.00." })], ended("stopped")))).toContain("Stopped: it reached its limit of $5.00.");
  });

  it("says once that a plan ran out, whose it was, and never in red", () => {
    const limit = { window: "five_hour", resetsAt: new Date(Date.now() + 3 * 3_600_000).toISOString() };
    const over = stateOf([failed("Your Claude plan's 5-hour limit ran out. It resets in 3 hours.", { planLimit: limit })], ended("failed"));
    const mine = draw(over);
    expect(mine).toMatch(/Your Claude plan(?:'|&#x27;)s 5-hour limit ran out · resets/);
    expect(mine.match(/ran out/g)).toHaveLength(1);
    expect(mine).not.toContain("text-destructive");
    expect(draw(over, { shared: true, viewer: SAM })).toMatch(/Alex(?:'|&#x27;)s Claude plan(?:'|&#x27;)s 5-hour limit ran out/);
    // What its own agent said about it stays.
    const said = stateOf([failed("Your Claude plan's limit ran out. Claude Code said: Extra usage is off.", { planLimit: { window: "other", resetsAt: null } })], ended("failed"));
    expect(draw(said)).toContain("Claude Code said: Extra usage is off.");
  });

  it("keeps why it failed from a reader who can't see the folder it used", () => {
    const hidden = draw(stateOf([failed(null, { hidden: true, sources: ["Finance"] })], ended("failed")), { shared: true, viewer: SAM });
    expect(wordsOf(hidden)).toContain("|Failed after 2 min|");
    expect(hidden).toContain("Error hidden, it used");
    expect(hidden).toContain("Finance");
  });

  it("says that it finished without posting where its agents post", () => {
    const posts = { ...ended("finished"), posts: true } as Partial<Run>;
    const silent = stateOf([finished({ summary: "Done." })], posts);
    expect(draw(silent)).toContain("Done.");
    expect(draw(stateOf([finished()], posts))).toContain("Otterflo finished without posting");
    expect(draw(stateOf([finished()], posts), { replies: [message({ id: "m-1", role: "assistant", content: "Here it is.", runId: "run-1", source: "post" })] })).not.toContain("without posting");
  });

  it("says so when it finished and left nothing to see", () => {
    const over = ended("finished");
    expect(draw(stateOf([...read, finished()], over))).toContain("Otterflo finished without an answer");
    expect(draw(stateOf([...read, says("Done."), finished()], over))).not.toContain("without an answer");
    // What it changed says enough, and a run at work isn't over.
    expect(draw(stateOf([...read, finished({ changedFiles: ["/Sales/pricing.md"] })], { ...over, changedFiles: ["/Sales/pricing.md"] }))).not.toContain("without an answer");
    expect(draw(stateOf(read))).not.toContain("without an answer");
  });

  it("names the files it couldn't save", () => {
    expect(draw(stateOf([says("Done."), finished({ conflicts: ["/Sales/pricing.md"] })], ended("finished")))).toContain("Not saved, because someone else changed it during the run: pricing.md");
  });
});

describe("someone's run in a chat the reader isn't in", () => {
  // What the API sends an owner or an admin: its agent, status and cost, and no word of what it does.
  const seen = (fields: Partial<Run>) => withRun(emptyRunState("run-1"), run({ contentHidden: true, ...fields }));
  const draws = (fields: Partial<Run>) => draw(seen(fields), { viewer: SAM });

  it("says that it goes on and offers to stop it, and says no cost yet", () => {
    const html = draws({ status: "running" });
    expect(wordsOf(html)).toContain("|Only Alex can see what Otterflo does here|");
    expect(html).toMatch(/<button[^>]*>.*Stop/s);
    expect(html).not.toContain("$");
  });

  it("says whom it waits for, or that it hasn't started", () => {
    const waits = draws({ status: "waiting_approval" });
    expect(wordsOf(waits)).toContain("|Waiting for Alex|");
    // Quiet: it doesn't wait for the reader.
    expect(waits).not.toContain("Waiting for you");
    expect(waits).not.toContain("amber");
    expect(wordsOf(draws({ status: "queued", startedAt: null }))).toContain("|Queued, waiting for Otterflo to start|");
  });

  it("says how it ended and what it cost, with nothing left to stop", () => {
    const usage = { inputTokens: 5, outputTokens: 5, costCents: 42 };
    const done = draws({ ...ended("finished"), usage });
    expect(wordsOf(done)).toContain("|Otterflo worked for 2 minutes|");
    expect(wordsOf(done)).toContain("|Only Alex can see what Otterflo did here · $0.42|");
    expect(done).not.toContain("<button");
    expect(wordsOf(draws(ended("failed")))).toContain("|Failed|");
    expect(wordsOf(draws(ended("stopped")))).toContain("|Stopped|");
  });
});

describe("a turn's own parts", () => {
  it("opens on plain lines with every step a click away, and says what it worked with", () => {
    const state = stateOf([...read, says("Done."), finished()], ended("finished"));
    const props = { id: "work", run: state, steps: turnSteps(runPieces(state)), viewerId: ALEX.userId, facts: ["Claude Sonnet 5.5", "with Alex's access"] };
    const open = vi.fn();
    const inChat = markup(scene(), createElement(SessionContext, { value: { runId: null, open, toggle: open, close: open } }, createElement(TurnWork, props)));
    expect(inChat).toContain("See every step");
    expect(inChat).not.toContain('aria-label="Show the details"');
    expect(wordsOf(inChat)).toContain("Claude Sonnet 5.5 · with Alex's access");
    // Where a run shows without a steps panel, each step opens on its raw facts instead.
    const alone = markup(scene(), createElement(TurnWork, props));
    expect(alone).not.toContain("See every step");
    expect(alone).toContain('aria-label="Show the details"');
  });

  it("puts nothing after a message when nothing followed it", () => {
    const html = markup(
      scene(),
      createElement(
        SharedChatContext,
        { value: { shared: true, viewerId: ALEX.userId, creator: ALEX } },
        createElement(Turn, {
          agent: { harness: "otterflo", name: "Otterflo" },
          label: "Otterflo for you",
          head: createElement(TurnHead, { line: { state: "done", parts: ["Worked for 2 minutes"] } }),
          live: false,
          parts: [
            { key: "a", node: "Starting." },
            { key: "b", wide: true, node: "Use the Q4 numbers" },
          ],
        }),
      ),
    );
    expect(html.match(/>Otterflo</g)).toHaveLength(1);
    expect(wordsOf(html)).toContain("Starting.|Use the Q4 numbers");
  });
});
