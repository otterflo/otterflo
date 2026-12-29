import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApprovalCard } from "../approval-card";
import { approvalInputText, approvalQuestion, offersAlwaysAllow } from "../approval-text";
import type { Approval } from "../run-types";

/*
 * A chat run asks before it gets a secret (contracts/secrets.md, "Chats"): one card per secret,
 * every time. It offers Allow once and Deny, never Always allow.
 */

function useSecret(partial: Partial<Approval> = {}): Approval {
  return {
    id: "approval-secret",
    runId: "run-1",
    tool: "use_secret",
    title: "Use STRIPE_SECRET_KEY in this chat?",
    details: "Claude Code would get STRIPE_SECRET_KEY as an environment variable in its sandbox for this run. Nobody sees its value.",
    input: { name: "STRIPE_SECRET_KEY", scope: "/Development/web" },
    requestedFor: { userId: "user-1", name: "Alex Morgan" },
    createdAt: "2026-11-27T10:00:00.000Z",
    status: "pending",
    decision: null,
    message: null,
    decidedAt: null,
    expiresAt: "2026-11-27T10:05:00.000Z",
    ...partial,
  };
}

function card(value: Approval): string {
  return renderToStaticMarkup(
    createElement(ApprovalCard, {
      approval: value,
      agent: { id: "claude-code" },
      agentName: "Claude Code",
      viewerId: "user-1",
      deciding: undefined,
      denying: false,
      onDenyingChange: () => {},
      onDecide: () => {},
    }),
  );
}

const buttonTexts = (html: string) =>
  [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map(([, inner]) => inner!.replace(/<[^>]+>/g, "").replace(/[^A-Za-z ]+$/, "").trim());

describe("the use_secret card", () => {
  it("asks in the card's own words, with Allow once and Deny only", () => {
    const html = card(useSecret());
    expect(html).toContain("Use STRIPE_SECRET_KEY in this chat?");
    const answers = buttonTexts(html).filter((text) => /^(Deny|Always allow|Allow once)/.test(text));
    expect(answers).toEqual(["Allow once", "Deny"]);
  });

  it("keeps Always allow on other cards", () => {
    const html = card(useSecret({ tool: "shell", title: "Run a command", input: { command: "npm test" } }));
    expect(buttonTexts(html).filter((text) => /^(Deny|Always allow|Allow once)/.test(text))).toEqual(["Allow once", "Always allow", "Deny"]);
  });

  it("shows the secret's name and where it is set, never a value", () => {
    expect(approvalInputText(useSecret())).toBe("STRIPE_SECRET_KEY\nSet for /Development/web");
    expect(approvalInputText(useSecret({ input: { name: "SENDGRID_API_KEY", scope: null } }))).toBe("SENDGRID_API_KEY\nSet for the whole workspace");
    expect(approvalQuestion("Use STRIPE_SECRET_KEY in this chat?")).toBe("Use STRIPE_SECRET_KEY in this chat?");
  });

  it("asks every time, as the other cards do whose yes stands for this once", () => {
    expect(offersAlwaysAllow({ tool: "use_secret" })).toBe(false);
    expect(offersAlwaysAllow({ tool: "otterflo:use_secret" })).toBe(false);
    // A routine that would get more, and a whole artboard to delete: the API takes a yes to them as this once.
    expect(offersAlwaysAllow({ tool: "update_routine", routine: { id: "r1", raises: ["plan"] } })).toBe(false);
    expect(offersAlwaysAllow({ tool: "update_routine", routine: null })).toBe(true);
    expect(offersAlwaysAllow({ tool: "design_delete_nodes", input: { oids: ["a1b2c3", "d4e5f6g7"] } })).toBe(false);
    // The runner asks about every push that rewrites the branch.
    expect(offersAlwaysAllow({ tool: "git_push", input: { forced: true } })).toBe(false);
    expect(offersAlwaysAllow({ tool: "git_push", input: { forced: false } })).toBe(true);
    expect(offersAlwaysAllow({ tool: "design_delete_nodes", input: { oids: ["a1b2c3"] } })).toBe(true);
    expect(offersAlwaysAllow({ tool: "change_plugin_rules" })).toBe(false);
    // A save-back after the run read its person's own account: that run's changes only.
    expect(offersAlwaysAllow({ tool: "save_shared" })).toBe(false);
    expect(offersAlwaysAllow({ tool: "git_push" })).toBe(true);
    expect(offersAlwaysAllow({ tool: "write_file" })).toBe(true);
  });
});
