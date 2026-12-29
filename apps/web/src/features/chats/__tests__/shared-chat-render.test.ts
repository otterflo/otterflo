import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import type { AccessRequest } from "../access-requests";
import { HiddenApprovalRow } from "../approval-card";
import { StopButton } from "../composer";
import { HiddenAnswer } from "../hidden-line";
import { HiddenFile } from "../message-files";
import { NoAccess } from "../no-access";
import { emptyRunState, type RunState, type StepView } from "../run-state";
import { parseApproval } from "../run-types";
import { MessageInQueue } from "../sent-while-working";
import { WorkRows } from "../work-line";
import { runPieces, turnSteps } from "../work-lines";

/*
 * A shared chat as it renders (server-side, no browser): what a reader sees of a hidden part, the
 * stop popover's trigger and the request-access screens.
 */

const alex = { userId: "u-alex", name: "Alex Morgan" };
const sam = { userId: "u-sam", name: "Sam Taylor" };
const html = (element: ReactElement) => renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, element));

const step = (stepId: string, change: Partial<StepView> = {}): StepView => ({
  stepId,
  tool: { name: "read_file", server: "otterflo" },
  title: `Read ${stepId}.md`,
  status: "ok",
  summary: null,
  ...change,
});

describe("hidden parts as a reader sees them", () => {
  it("says an answer is hidden and where it came from, and nothing of it", () => {
    const folder = html(createElement(HiddenAnswer, { sources: ["Customer data"] }));
    expect(folder).toContain("Answer hidden");
    expect(folder).toContain("It used");
    expect(folder).toContain("Customer data");
    expect(folder).toContain("which you can&#x27;t open");

    const source = html(createElement(HiddenAnswer, { sources: [], dataSources: ["Larkspur"] }));
    expect(source).toContain("It read");
    expect(source).toContain("Larkspur");
    expect(source).toContain("with more access than yours");
  });

  it("lists places as 'A, B and C', each comma against its place, not set apart by the row's gap", () => {
    const text = (markup: string) => markup.replace(/<[^>]+>/g, "|").replace(/\|[| ]*/g, "|");
    const three = html(createElement(HiddenAnswer, { sources: ["Customer data", "Customer success", "Sales"] }));
    expect(text(three)).toContain("|Customer data|,|Customer success|and|Sales|");
    // The comma shares a wrapper with its place, so no gap comes between them.
    expect(three).toMatch(/Customer data<\/span><\/span><span class="text-muted-foreground">,<\/span><\/span>/);
    const two = html(createElement(HiddenAnswer, { sources: ["Customer data", "Finance"] }));
    expect(text(two)).toContain("|Customer data|and|Finance|");
    expect(two).not.toContain(">,<");
  });

  it("folds hidden steps into one line per place, and says who a hidden step waits for", () => {
    const run: RunState = {
      ...emptyRunState("run-1"),
      stepApproval: { s4: "a-1" },
      approvals: { "a-1": parseApproval({ id: "a-1", runId: "run-1", requestedFor: sam, status: "pending", hidden: true, sources: ["Customer data"] })! },
      blocks: [
        {
          kind: "steps",
          key: "steps-1",
          steps: [
            step("churn-notes"),
            step("s2", { hidden: "Customer data", hiddenKind: "folder", title: "" }),
            step("s3", { hidden: "Customer data", hiddenKind: "folder", title: "" }),
            step("s4", { hidden: "Customer data", hiddenKind: "folder", title: "", status: "running" }),
          ],
        },
      ],
    };
    const markup = html(createElement(WorkRows, { steps: turnSteps(runPieces(run)), run, viewerId: sam.userId }));
    expect(markup).toContain("Read churn-notes.md");
    expect(markup).toContain("2 steps in");
    expect(markup).toContain("A step in");
    expect(markup).toContain("Waiting for you");
    expect(markup.match(/<li/g)).toHaveLength(3);
  });

  it("shows a hidden card as whom it asked and how it went, never what it asked", () => {
    const pending = parseApproval({ id: "a-1", runId: "run-1", requestedFor: alex, status: "pending", createdAt: new Date().toISOString(), hidden: true, sources: ["Customer data"] })!;
    const waiting = html(createElement(HiddenApprovalRow, { approval: pending, by: null, viewerId: sam.userId }));
    expect(waiting).toContain("Asked Alex before a step in");
    expect(waiting).toContain("Customer data");
    expect(waiting).toContain("Waiting for Alex");

    const allowed = { ...pending, status: "allowed" as const, decision: "allow_once" as const, decidedAt: "2026-11-23T09:13:00.000Z" };
    const answered = html(createElement(HiddenApprovalRow, { approval: allowed, by: alex, viewerId: sam.userId }));
    expect(answered).toContain("Alex allowed it once");
    expect(answered).not.toContain("Waiting");
  });

  it("names a person's hidden files by their folder, and one from before sharing as a file they can't open", () => {
    const inFolder = html(createElement(HiddenFile, { folder: "Customer data" }));
    expect(inFolder).toContain("A file in");
    expect(inFolder).toContain("Customer data");
    expect(html(createElement(HiddenFile, { folder: null }))).toContain("A file you can&#x27;t open");
  });
});

describe("someone else's run", () => {
  it("shows Stop off, with the reason for screen readers", () => {
    const markup = html(
      createElement(StopButton, {
        stopping: false,
        onStop: () => {},
        disabledReason: "Only Alex or an admin can stop it",
        blockedBy: { owner: "Alex", people: [{ name: "Alex", does: "runs it, made this chat" }] },
        reasonId: "stop-reason",
      }),
    );
    expect(markup).toMatch(/<button[^>]*aria-label="Stop the agent"[^>]*aria-describedby="stop-reason"/);
    expect(markup).toContain('id="stop-reason"');
    expect(markup).toContain("Only Alex or an admin can stop it");
  });

  it("shows a queued message, which goes back to the box or is taken back", () => {
    const markup = html(
      createElement(MessageInQueue, {
        message: { chatId: "chat-1", input: { content: "Can you also flag accounts with no logins this month?", agent: { id: "claude-code" } } },
        first: true,
        agentName: "Claude Code",
        onEdit: () => {},
        onCancel: () => {},
        onRetry: () => {},
      }),
    );
    expect(markup).toContain("Sends when Claude Code finishes");
    expect(markup).toContain(">Edit<");
    expect(markup).toContain(">Take back<");
  });
});

describe("a chat the person can't open", () => {
  const forbidden = (details: Record<string, unknown>) =>
    new ApiError("api", 403, "forbidden", "Alex Morgan hasn't shared this chat with you.", { error: { code: "forbidden", details } });
  const base = { creator: alex, askFrom: "creator", canRequestAccess: true, request: null };
  const request: AccessRequest = {
    id: "req-1",
    chatId: "chat-1",
    requester: { userId: "u-blake", name: "Blake Price", image: null },
    access: "reply",
    note: "I'm taking over the Ferro & Sons renewal.",
    status: "open",
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    answeredBy: null,
    answeredAt: null,
    grantedAccess: null,
    answerNote: null,
  };

  it("says whose chat it is and offers to ask them", () => {
    const markup = html(createElement(NoAccess, { chatId: "chat-1", error: forbidden(base), onNewChat: () => {} }));
    expect(markup).toContain("Alex hasn&#x27;t shared this chat with you");
    expect(markup).toContain("Only the people Alex adds can open it.");
    expect(markup).toContain("Ask Alex to share it");
  });

  it("shows the request waiting, with Cancel request", () => {
    const markup = html(createElement(NoAccess, { chatId: "chat-1", error: forbidden({ ...base, canRequestAccess: false, request }), onNewChat: () => {} }));
    expect(markup).toContain("Request sent to Alex");
    expect(markup).toContain("It&#x27;s in Alex&#x27;s Inbox. You&#x27;ll hear back here and in yours.");
    expect(markup).toContain("Waiting");
    // Amber is for what waits for the reader, and this waits for Alex.
    expect(markup).not.toMatch(/amber|text-warning/);
    expect(markup).toContain("Can reply");
    expect(markup).toContain("I&#x27;m taking over the Ferro &amp; Sons renewal.");
    // ⌘⌫ still cancels it; the key is in the tooltip, not a chip.
    expect(markup).toMatch(/<button[^>]*aria-keyshortcuts="Meta\+Backspace"[^>]*>Cancel request<\/button>/);
  });

  it("says when nobody can be asked, and when the chat isn't there", () => {
    const cannot = html(createElement(NoAccess, { chatId: "chat-1", error: forbidden({ ...base, canRequestAccess: false }), onNewChat: () => {} }));
    expect(cannot).toContain("Ask Alex to share it with you.");
    expect(cannot).not.toContain("<button");
    const gone = html(createElement(NoAccess, { chatId: "chat-1", error: new ApiError("api", 404, "not_found", "Not found"), onNewChat: () => {} }));
    expect(gone).toContain("This chat isn&#x27;t here");
  });
});
