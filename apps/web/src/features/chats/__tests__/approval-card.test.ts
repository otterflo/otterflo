import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApprovalCard } from "../approval-card";
import { approvalInputText, canAllow, changesRules, goesOut, isAskRun, offersAlwaysAllow, previewLines, writesToAnApp } from "../approval-text";
import { approvalKeyDecision } from "../keys";
import { applyRunEvent, emptyRunState } from "../run-state";
import { parseApproval, parseRunEvent, type Approval } from "../run-types";
import { EMAIL_CARD } from "@/features/plugins/__tests__/fixtures";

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
      ["Allow once", true],
      ["Always allow", true],
      ["Deny", false],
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
      ["Allow once", true],
      ["Always allow", true],
      ["Deny", false],
    ]);
    expect(parseApproval({ ...cutWriteFile(), input: { path: "/General/plan.md", content: "Short" } })?.inputTruncated).toBeUndefined();
  });

  it("lets a whole input be allowed, with no note", () => {
    const whole = card(approval());
    expect(canAllow(approval())).toBe(true);
    expect(whole).not.toContain("was cut");
    expect(answers(whole)).toEqual([
      ["Allow once", false],
      ["Always allow", false],
      ["Deny", false],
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
    expect(texts(askCard(approval(), { permissionMode: "ask" })).filter((text) => /allow|deny/i.test(text))).toEqual(["Allow once", "Deny"]);
    // Any other run keeps it.
    expect(texts(askCard(approval(), { permissionMode: null })).filter((text) => /allow|deny/i.test(text))).toEqual(["Allow once", "Always allow", "Deny"]);
    expect(texts(askCard(approval(), null)).filter((text) => /allow|deny/i.test(text))).toEqual(["Allow once", "Always allow", "Deny"]);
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

describe("a card for something that goes out through an app", () => {
  it("can be allowed when its calls came whole, whatever was cut from the copy of its input", () => {
    const shown = { inputTruncated: true, input: { inputs: [], inputTruncated: true } };
    expect(canAllow({ ...shown, plugin: EMAIL_CARD })).toBe(true);
    expect(canAllow({ plugin: { ...EMAIL_CARD, inputs: undefined } })).toBe(false);
    expect(canAllow({ ...shown, hidden: true, plugin: EMAIL_CARD } as never)).toBe(false);
  });

  it("is told by what it carries, or by its tool alone when the API sent nothing to show", () => {
    expect(writesToAnApp({ tool: "run_plugin_api", plugin: null })).toBe(true);
    expect(writesToAnApp({ tool: "otterflo:run_plugin_api" })).toBe(true);
    expect(writesToAnApp({ tool: "linear:create_issue", plugin: EMAIL_CARD })).toBe(true);
    expect(writesToAnApp(approval())).toBe(false);
    expect(writesToAnApp({ tool: "git_push", plugin: null })).toBe(false);
  });

  it("may be for an app of the person's own, which only the desktop app's sentence says", () => {
    const own = (tool: string, server: string, more = "") => goesOut({ tool, plugin: null, details: `It uses ${tool} on ${server}, one of your Claude Code's MCP servers.${more}` });
    expect(own("send_email", "gmail")).toBe(true);
    // Whatever the tool is called: Otterflo has a create_task of its own.
    expect(own("create_task", "clickup")).toBe(true);
    // An agent held to some folders says why it asks after it.
    expect(own("send_email", "gmail", " This agent may change only /Marketing, and Otterflo can't check what this does, so it asks.")).toBe(true);
    // Its first read where others read along asks too, and sends nothing.
    expect(own("search_threads", "gmail", " Others can read this chat. Always allow covers everything that only reads in gmail, here.")).toBe(false);

    expect(goesOut({ tool: "run_plugin_api", plugin: null, details: "" })).toBe(true);
    expect(goesOut({ tool: "run_plugin_api", plugin: EMAIL_CARD })).toBe(true);
    expect(goesOut(approval())).toBe(false);
    expect(goesOut({ tool: "shell", details: "It runs on Alex’s Mac, in the run's folder, as you." })).toBe(false);
    expect(goesOut({ tool: "Monitor", details: "Claude Code on Alex’s Mac asks before it uses Monitor." })).toBe(false);
  });

  it("knows that sentence as the desktop app writes it", async () => {
    // Read from disk: the two apps share no code.
    const fs = "node:fs";
    const { readFileSync } = (await import(/* @vite-ignore */ fs)) as { readFileSync: (path: URL, encoding: "utf8") => string };
    const mac = new URL("../../../../../desktop/src-tauri/src/mac_runs/", import.meta.url);
    const written = (file: string, words: RegExp) => words.exec(readFileSync(new URL(file, mac), "utf8"))?.[1] ?? "";
    const filled = (sentence: string) => sentence.replace("{}", "send_email").replace("{server}", "gmail").replace("{agent}", "Claude Code");
    const sentence = filled(written("rules.rs", /format!\("(It uses [^"]+)", tool\.name\)/));
    const read = filled(written("run.rs", /format!\("(Others can read this [^"]+)"/).replace("{}", "chat"));
    expect(sentence).toContain("send_email on gmail");
    expect(read).toContain("Others can read this chat");
    expect(goesOut({ tool: "send_email", details: sentence })).toBe(true);
    expect(goesOut({ tool: "search_threads", details: `${sentence} ${read}` })).toBe(false);
  });
});

describe("a card that would change what agents may do with an account", () => {
  const rules = approval({
    tool: "change_plugin_rules",
    title: "Change 2 rules for what agents may do in “Acme Slack”?",
    details: "Post and reply: Ask first → Always allow\nUpload a file: Ask first → Blocked\nFor every agent and routine, for everyone who can use it.",
    input: { plugin: "Acme Slack", changes: [{ ability: "post", rule: "allowed" }, { api: "slack.files.upload", rule: "off" }] },
  });

  it("says each rule in Otterflo's words, all of them, and not the agent's call", () => {
    const html = card(rules);
    expect(html).toContain("Change 2 rules for what agents may do in “Acme Slack”?");
    const words = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    for (const line of ["Post and reply Ask first becomes Always allow", "Upload a file Ask first becomes Blocked", "For every agent and routine, for everyone who can use it."]) expect(words).toContain(line);
    expect(html).not.toMatch(/slack\.files\.upload|&quot;|Show full input/);
  });

  it("offers a yes for this once, and takes it only from inside the card", () => {
    expect(buttons(card(rules)).map((button) => button.text).filter((text) => /always/i.test(text))).toEqual([]);
    expect(goesOut(rules)).toBe(true);
    expect(card(rules)).toContain("data-goes-out");
    const commandEnter = { key: "Enter", code: "Enter", metaKey: true, altKey: false, ctrlKey: false, shiftKey: false };
    expect(approvalKeyDecision(commandEnter, { inApprovalCard: false, fieldText: "", platform: "mac", ownKeysOnly: goesOut(rules) })).toBeNull();
  });

  it("isn't one whose tool is only called the same: that shows its call", () => {
    expect(changesRules({ ...rules, tool: "otterflo:change_plugin_rules" })).toBe(true);
    // Of an app of the person's own on their Mac, and of another server.
    const own = approval({ ...rules, details: "It uses change_plugin_rules on crm, one of your Claude Code's MCP servers." });
    for (const other of [own, approval({ ...rules, tool: "crm:change_plugin_rules" })]) {
      expect(changesRules(other)).toBe(false);
      expect(card(other)).toContain("slack.files.upload");
    }
    expect(goesOut(own)).toBe(true);
  });
});
