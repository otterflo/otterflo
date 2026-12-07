import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HiddenApprovalCard } from "../approval-card";
import { canAllow } from "../approval-text";
import { StopButton } from "../composer";
import { approvalKeyDecision } from "../keys";
import { whoCanStop } from "../run-state";
import { parseApproval } from "../run-types";

/*
 * The lead's calls for shared chats, until their boards land: a hidden card still takes Deny from
 * the person it waits for, and a member who can't stop a run sees Stop off with who can.
 */

const press = (key: string, mods: { metaKey?: boolean; altKey?: boolean } = {}) => ({
  key,
  code: key === "Enter" ? "Enter" : "Backspace",
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

/** A card hidden from Alex herself, as the API sends it: no tool, title, details or input. */
const hidden = parseApproval({
  id: "approval-7",
  runId: "run-1",
  requestedFor: { userId: "u-alex", name: "Alex Morgan" },
  createdAt: "2026-11-23T09:01:00.000Z",
  status: "pending",
  expiresAt: null,
  hidden: true,
  sources: ["Customer data"],
})!;

describe("a hidden card the person it waits for can't see", () => {
  it("takes Deny (⌘⌫), never Allow", () => {
    const context = { inApprovalCard: false, fieldText: null, platform: "mac" as const, allowable: canAllow(hidden) };
    expect(approvalKeyDecision(press("Enter", { metaKey: true }), context)).toBeNull();
    expect(approvalKeyDecision(press("Enter", { metaKey: true, altKey: true }), context)).toBeNull();
    expect(approvalKeyDecision(press("Backspace", { metaKey: true }), context)).toBe("deny");
  });

  it("says it waits for them and why they can't allow it (W28): Deny with its ⌘⌫ chip, Allow locked", () => {
    const html = renderToStaticMarkup(
      createElement(HiddenApprovalCard, {
        approval: hidden,
        agentName: "Otterflo",
        deciding: undefined,
        denying: false,
        onDenyingChange: () => {},
        onDecide: () => {},
      }),
    );
    expect(html).toContain("Otterflo is waiting for you");
    expect(html).toContain("You can&#x27;t see what it&#x27;s asking, so you can&#x27;t allow it.");
    expect(html).toContain("You can&#x27;t open Customer data");
    // Deny keeps ⌘⌫; its key shows in a tooltip, not a chip (the founder, 2026-12-03).
    expect(html).toMatch(/<button[^>]*aria-keyshortcuts="Meta\+Backspace"[^>]*>Deny<\/button>/);
    // Allow once shows, locked and off: it never answers ⌘↵.
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Allow once: you can&#x27;t see what it asks"/);
    expect(html).not.toMatch(/aria-keyshortcuts="Meta\+Enter"/);
    // No Stop unless the chat gives one.
    expect(html).not.toContain(">Stop");
    // The reason field once Deny is pressed (or ⌘⌫ from the composer).
    const denying = renderToStaticMarkup(
      createElement(HiddenApprovalCard, {
        approval: hidden,
        agentName: "Otterflo",
        deciding: undefined,
        denying: true,
        onDenyingChange: () => {},
        onDecide: () => {},
      }),
    );
    expect(denying).toContain('placeholder="Tell Otterflo why (optional)"');
  });
});

describe("Stop for a member who can't stop someone else's run", () => {
  it("says who can stop it", () => {
    expect(whoCanStop("Alex Morgan", "Sam Taylor")).toBe("Only Alex, Sam or an admin can stop it");
    expect(whoCanStop("Alex Morgan", "Alex Morgan")).toBe("Only Alex or an admin can stop it");
    expect(whoCanStop(null, undefined)).toBe("Only the person it works for, the chat's creator or an admin can stop it");
  });

  it("shows Stop off, with the reason as its description, and no ⌘. on it", () => {
    const html = renderToStaticMarkup(
      createElement(StopButton, { stopping: false, onStop: () => {}, disabledReason: "Only Alex, Sam or an admin can stop it", reasonId: "stop-why" }),
    );
    const stop = /<button[^>]*aria-label="Stop the agent"[^>]*>/.exec(html)?.[0] ?? "";
    expect(stop).toContain('aria-disabled="true"');
    expect(stop).toContain('aria-describedby="stop-why"');
    // The wrapper that takes the hover isn't a tab stop.
    expect(html).toMatch(/^<span[^>]*class="inline-flex"[^>]*>/);
    expect(/^<span[^>]*>/.exec(html)?.[0]).not.toContain("tabindex");
    expect(html).toContain('<span id="stop-why" class="sr-only">Only Alex, Sam or an admin can stop it</span>');
    expect(html).not.toContain("aria-keyshortcuts");

    const allowed = renderToStaticMarkup(createElement(StopButton, { stopping: false, onStop: () => {}, reasonId: "stop-why" }));
    expect(allowed).toMatch(/aria-keyshortcuts="Meta\+Period"/);
    expect(allowed).not.toContain('aria-disabled="true"');
  });
});
