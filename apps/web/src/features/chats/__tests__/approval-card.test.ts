import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApprovalCard } from "../approval-card";
import { approvalInputText, canAllow, previewLines } from "../approval-text";
import type { Approval } from "../run-types";

const lines = Array.from({ length: 30 }, (_, index) => `echo step ${index + 1}`).join("\n");

function approval(partial: Partial<Approval> = {}): Approval {
  return {
    id: "approval-1",
    runId: "run-1",
    tool: "shell",
    title: "Run a command",
    details: "Otterflo wants to run a command in its sandbox.",
    input: { command: lines },
    requestedFor: { userId: "user-1", name: "Priya Shah" },
    createdAt: "2026-11-23T10:00:00.000Z",
    status: "pending",
    decision: null,
    message: null,
    decidedAt: null,
    expiresAt: null,
    ...partial,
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

  it("can't be allowed when the API cut the input short: says so, and only Deny works", () => {
    const cut = approval({ inputTruncated: true });
    expect(canAllow(cut)).toBe(false);
    expect(canAllow(approval())).toBe(true);

    const html = card(cut);
    expect(html).toContain("Part of this input was cut, so you can&#x27;t allow it.");
    const answers = buttons(html).filter((button) => /^(Deny|Always allow|Allow once)/.test(button.text));
    expect(answers.map(({ text, disabled }) => [text.replace(/[^A-Za-z ]+$/, "").trim(), disabled])).toEqual([
      ["Deny", false],
      ["Always allow", true],
      ["Allow once", true],
    ]);

    // An input that wasn't cut: both Allow buttons work, and there is no note.
    const whole = card(approval());
    expect(whole).not.toContain("was cut");
    expect(buttons(whole).filter((button) => /^(Always allow|Allow once)/.test(button.text)).every((button) => !button.disabled)).toBe(true);
  });

  it("tells someone else watching the run that it can't be allowed", () => {
    const html = card(approval({ inputTruncated: true }), "user-2");
    expect(html).toContain("Part of this input was cut, so it can&#x27;t be allowed.");
    expect(buttons(html).some((button) => /Allow/.test(button.text))).toBe(false);
  });
});
