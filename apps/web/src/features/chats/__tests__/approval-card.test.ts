import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApprovalCard } from "../approval-card";
import { approvalInputText, canAllow, isAskRun, offersAlwaysAllow, previewLines } from "../approval-text";
import { approvalKeyDecision } from "../keys";
import { applyRunEvent, emptyRunState } from "../run-state";
import { parseApproval, parseRunEvent, type Approval } from "../run-types";

const lines = Array.from({ length: 30 }, (_, index) => `echo step ${index + 1}`).join("\n");

function approval(partial: Partial<Approval> = {}): Approval {
  return {
    id: "approval-1",
    runId: "run-1",
    tool: "shell",
    title: "Run a command",
    details: "Otterflo wants to run a command in its sandbox.",
    input: { command: lines },
    requestedFor: { userId: "user-1", name: "Alex Morgan" },
    createdAt: "2026-11-23T10:00:00.000Z",
    status: "pending",
    decision: null,
    message: null,
    decidedAt: null,
    expiresAt: null,
    ...partial,
  };
}

/**
 * A write_file card as the API sends it when the content was longer than it keeps (64 KiB): the
 * mark is inside `input` (contracts/agent-runs.md, "Approvals"), never beside it.
 */
function cutWriteFile(): Record<string, unknown> {
  return {
    id: "approval-9",
    runId: "run-1",
    tool: "write_file",
    title: "Save plan.md",
    details: "Otterflo wants to save /General/plan.md.",
    input: { path: "/General/plan.md", content: "Line of the plan\n".repeat(3800), inputTruncated: true },
    requestedFor: { userId: "user-1", name: "Alex Morgan" },
    createdAt: "2026-11-23T10:00:00.000Z",
    status: "pending",
    decision: null,
    message: null,
    decidedAt: null,
    expiresAt: null,
  };
}

function card(value: Approval, viewerId = "user-1"): string {
  return renderToStaticMarkup(
    createElement(ApprovalCard, {
      approval: value,
      agent: { id: "otterflo" },
      agentName: "Otterflo",
      viewerId,
      deciding: undefined,
      denying: false,
      onDenyingChange: () => {},
      onDecide: () => {},
    }),
  );
}

/** Each button's text and whether it is disabled. */
function buttons(html: string): Array<{ text: string; disabled: boolean }> {
  return [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map(([, attributes, inner]) => ({
    text: inner!.replace(/<[^>]+>/g, "").trim(),
    disabled: /\sdisabled=""/.test(attributes!),
  }));
}

/** The answer buttons: [label, disabled]. */
const answers = (html: string) =>
  buttons(html)
    .filter((button) => /^(Deny|Always allow|Allow once)/.test(button.text))
    .map(({ text, disabled }) => [text.replace(/[^A-Za-z ]+$/, "").trim(), disabled]);

const commandEnter = { key: "Enter", code: "Enter", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false };

describe("approval input", () => {
  it("keeps the whole request and shows its first lines until opened", () => {
    const text = approvalInputText(approval())!;
    expect(text.split("\n")).toHaveLength(30);
    expect(previewLines(text)).toEqual({ text: lines.split("\n").slice(0, 12).join("\n"), more: 18 });

    const html = card(approval());
    expect(html).toContain("echo step 12");
    expect(html).not.toContain("echo step 13");
    expect(buttons(html).find((button) => button.text === "Show full input")).toEqual({ text: "Show full input", disabled: false });
  });

  it("can't be allowed from a live card whose input the API cut: says so, only Deny works, ⌘↵ does nothing", () => {
    const event = parseRunEvent("approval.requested", { seq: 7, approval: cutWriteFile() });
    expect(event?.type).toBe("approval.requested");
    const state = applyRunEvent(emptyRunState("run-1"), event!);
    const live = state.approvals["approval-9"]!;
    expect(live.inputTruncated).toBe(true);
    expect(canAllow(live)).toBe(false);

    const html = card(live);
    expect(html).toContain("Part of this input was cut, so you can&#x27;t allow it.");
    expect(answers(html)).toEqual([
      ["Deny", false],
      ["Always allow", true],
      ["Allow once", true],
    ]);
    expect(approvalKeyDecision(commandEnter, { inApprovalCard: false, fieldText: null, platform: "mac", allowable: canAllow(live) })).toBeNull();
    // The mark is the card's to say, not a line in the request.
    expect(approvalInputText(live)).not.toContain("inputTruncated");
  });

  it("shows a file sent as base64 as the API shows it: its text, or a binary file's name, size, type and hash", () => {
    // contracts/agent-runs.md, "Files as base64": the API puts text in `content`, and sums up binary bytes.
    const text = { tool: "write_file", input: { path: "/Marketing/notes.md", content: "# Notes\n\nShip on Friday." } };
    expect(approvalInputText(text)).toBe("/Marketing/notes.md\n\n# Notes\n\nShip on Friday.");
    const binary = { tool: "write_file", input: { path: "/Finance/reports/q4-chart.png", contentBase64: "[a binary file: q4-chart.png, 48 KB, image/png, sha256 1a2b3c4d5e6f]" } };
    expect(approvalInputText(binary)).toBe("/Finance/reports/q4-chart.png\n\n[a binary file: q4-chart.png, 48 KB, image/png, sha256 1a2b3c4d5e6f]");
  });

  it("reads the API's mark on an approval that didn't go through the parser too", () => {
    const raw = cutWriteFile() as unknown as Approval;
    expect(canAllow(raw)).toBe(false);
    expect(answers(card(raw))).toEqual([
      ["Deny", false],
      ["Always allow", true],
      ["Allow once", true],
    ]);
    expect(parseApproval({ ...cutWriteFile(), input: { path: "/General/plan.md", content: "Short" } })?.inputTruncated).toBeUndefined();
  });

  it("lets a whole input be allowed, with no note", () => {
    const whole = card(approval());
    expect(canAllow(approval())).toBe(true);
    expect(whole).not.toContain("was cut");
    expect(answers(whole)).toEqual([
      ["Deny", false],
      ["Always allow", false],
      ["Allow once", false],
    ]);
  });

  it("tells someone else watching the run that it can't be allowed", () => {
    const html = card(parseApproval(cutWriteFile())!, "user-2");
    expect(html).toContain("Part of this input was cut, so it can&#x27;t be allowed.");
    expect(buttons(html).some((button) => /Allow/.test(button.text))).toBe(false);
  });
});

describe("a card in a run in Ask", () => {
  const askCard = (value: Approval, run: { permissionMode?: string | null } | null) =>
    renderToStaticMarkup(
      createElement(ApprovalCard, {
        approval: value,
        run,
        agent: { id: "otterflo" },
        agentName: "Otterflo",
        viewerId: "user-1",
        deciding: undefined,
        denying: false,
        onDenyingChange: () => {},
        onDecide: () => {},
      }),
    );

  it("offers Allow once and Deny, never Always allow, which would stop the tool asking for the rest of the run", () => {
    const texts = (html: string) => buttons(html).map((button) => button.text.replace(/[⌘⌥⌫↵]|Ctrl|Alt/g, "").trim());
    expect(texts(askCard(approval(), { permissionMode: "ask" })).filter((text) => /allow|deny/i.test(text))).toEqual(["Deny", "Allow once"]);
    // Any other run keeps it.
    expect(texts(askCard(approval(), { permissionMode: null })).filter((text) => /allow|deny/i.test(text))).toEqual(["Deny", "Always allow", "Allow once"]);
    expect(texts(askCard(approval(), null)).filter((text) => /allow|deny/i.test(text))).toEqual(["Deny", "Always allow", "Allow once"]);
  });

  it("says so in the rule every screen uses, and ⌥⌘↵ from the chat does nothing there", () => {
    expect(isAskRun({ permissionMode: "ask" })).toBe(true);
    expect(isAskRun({ permissionMode: null })).toBe(false);
    expect(isAskRun(undefined)).toBe(false);
    expect(offersAlwaysAllow(approval(), { permissionMode: "ask" })).toBe(false);
    expect(offersAlwaysAllow(approval(), { permissionMode: null })).toBe(true);
    // A card that asks every time never offers it either.
    expect(offersAlwaysAllow(approval({ tool: "otterflo:use_secret" }), null)).toBe(false);
    const altCommandEnter = { key: "Enter", code: "Enter", metaKey: true, altKey: true, ctrlKey: false, shiftKey: false };
    const commandEnter = { ...altCommandEnter, altKey: false };
    const context = { inApprovalCard: false, fieldText: null, platform: "mac" as const };
    expect(approvalKeyDecision(altCommandEnter, { ...context, alwaysAllow: false })).toBeNull();
    expect(approvalKeyDecision(commandEnter, { ...context, alwaysAllow: false })).toBe("allow_once");
    expect(approvalKeyDecision(altCommandEnter, context)).toBe("always_allow");
  });
});
