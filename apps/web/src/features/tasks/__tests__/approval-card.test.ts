import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApprovalCard, approvalRequest } from "../run-card";
import type { RunApproval } from "../run-events";

const content = ["# Launch FAQ", "", ...Array.from({ length: 30 }, (_, index) => `${index + 1}. Seats are billed monthly.`)].join("\n");

/** An approval as the API sends it: the flag for a cut input sits inside `input`. */
function approval(input: Record<string, unknown>): RunApproval {
  return {
    id: "ap-1",
    runId: "run-1",
    tool: "write_file",
    title: "Save faq.md",
    details: "Claude Code wants to save /Marketing/faq.md.",
    input,
    requestedFor: { userId: "u_alex", name: "Alex Morgan" },
    createdAt: "2026-11-23T10:00:00.000Z",
    status: "pending",
    expiresAt: null,
    resolved: null,
  };
}

function card(value: RunApproval): string {
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(ApprovalCard, { approval: value, agentName: "Claude Code", workspaceId: "ws_1", now: new Date("2026-11-23T10:00:00.000Z") }),
    ),
  );
}

/** Each button's text and whether it is disabled. */
function buttons(html: string): Map<string, boolean> {
  const states = new Map<string, boolean>();
  for (const [, attributes, inner] of html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)) {
    const text = inner!.replace(/<[^>]+>/g, "").trim();
    const label = ["Deny", "Always allow", "Allow once"].find((name) => text.startsWith(name));
    if (label) states.set(label, /\sdisabled=""/.test(attributes!));
  }
  return states;
}

describe("a task's approval card", () => {
  it("shows the request: the path and the start of what the agent would save", () => {
    const html = card(approval({ path: "/Marketing/faq.md", content }));
    expect(html).toContain("/Marketing/faq.md");
    expect(html).toContain("# Launch FAQ");
    expect(html).toContain("Show full input");
    expect(buttons(html)).toEqual(
      new Map([
        ["Deny", false],
        ["Always allow", false],
        ["Allow once", false],
      ]),
    );
    expect(html).not.toContain("Part of this input was cut");
  });

  it("withholds Allow when the API cut the input, and says so", () => {
    const html = card(approval({ path: "/Marketing/faq.md", content, inputTruncated: true }));
    expect(buttons(html)).toEqual(
      new Map([
        ["Deny", false],
        ["Always allow", true],
        ["Allow once", true],
      ]),
    );
    expect(html).toContain("Part of this input was cut");
    expect(html).toContain("ask Claude Code to split it up");
  });

  it("withholds Allow when the input was too large to show at all", () => {
    const html = card(approval({ note: "The input was too large to show.", inputTruncated: true }));
    expect(buttons(html).get("Allow once")).toBe(true);
    expect(html).toContain("Part of this input was cut");
  });

  it("offers no Always allow where the tool asks every time, as in a chat", () => {
    for (const tool of ["run_plugin_api", "use_secret", "save_shared"]) {
      const html = card({ ...approval({ api: "notion.pages.create", input: { title: "Riley Moore: setup call" } }), tool });
      expect([...buttons(html).keys()], tool).toEqual(["Deny", "Allow once"]);
    }
  });
});

describe("approvalRequest", () => {
  it("reads the cut flag where the API puts it, inside the input", () => {
    expect(approvalRequest(approval({ path: "/a.md", inputTruncated: true }))).toMatchObject({
      input: { path: "/a.md", inputTruncated: true },
      inputTruncated: true,
    });
    expect(approvalRequest(approval({ path: "/a.md" }))).not.toHaveProperty("inputTruncated");
  });

  it("takes an input that isn't an object as an empty one", () => {
    expect(approvalRequest({ tool: "shell", details: "Run a command", input: null })).toEqual({ tool: "shell", details: "Run a command", input: {} });
    expect(approvalRequest({ tool: "shell", details: "", input: ["ls"] }).input).toEqual({});
  });
});
