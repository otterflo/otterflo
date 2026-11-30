import { describe, expect, it } from "vitest";
import type { Approval } from "@/features/chats/run-types";
import { agentLogoId, agentName, answerLine, answerTitle, approvalPageState, askerName } from "../approval-state";
import { connectLines, workspaceMcpUrl } from "../connect-lines";

describe("connect an agent", () => {
  const url = "http://api.otterflo.localhost:4300/mcp/w/w1";

  it("adds the workspace's own address, which the agent signs in to with no key", () => {
    expect(workspaceMcpUrl("http://api.otterflo.localhost:4300/", "w1")).toBe(url);
    const lines = connectLines("http://api.otterflo.localhost:4300", "w1", "acme");
    expect(lines.map((line) => line.agent)).toEqual(["claude-code", "codex", "github-copilot", "cursor", "gemini-cli", "opencode", "antigravity", "kiro", "grok-build"]);
    for (const line of lines) {
      expect(line.text, line.agent).toContain(url);
      expect(line.text, line.agent).not.toMatch(/ofk_|Bearer|Authorization/);
    }
    const by = (agent: string) => lines.find((line) => line.agent === agent)!;
    expect(by("claude-code").text).toBe(`claude mcp add --transport http otterflo ${url}`);
    expect(by("codex").text).toBe(`codex mcp add otterflo --url ${url}\ncodex mcp login otterflo`);
    expect(by("gemini-cli").text).toBe(`gemini mcp add --transport http otterflo-acme ${url}`);
    expect(by("gemini-cli").then).toContain("/mcp auth otterflo-acme");
    expect(JSON.parse(by("cursor").text)).toEqual({ mcpServers: { otterflo: { url } } });
    expect(JSON.parse(by("opencode").text).mcp.otterflo).toEqual({ type: "remote", url });
    expect(JSON.parse(by("antigravity").text)).toEqual({ mcpServers: { otterflo: { serverUrl: url } } });
    expect(by("github-copilot").text).toBe(`code --add-mcp '{"name":"otterflo","type":"http","url":"${url}"}'`);
    expect(by("kiro").file).toBe(".kiro/settings/mcp.json");
  });
});

describe("an approval's own page", () => {
  const card = (over: Partial<Approval> = {}): Approval => ({
    id: "a1",
    runId: "",
    tool: "write_file",
    title: "Save plan.md",
    details: "Claude Code wants to save /General/plan.md.",
    input: {},
    requestedFor: { userId: "u1", name: "Alex Morgan" },
    createdAt: "2026-11-28T10:00:00.000Z",
    status: "pending",
    decision: null,
    message: null,
    decidedAt: null,
    expiresAt: "2026-11-28T10:10:00.000Z",
    agent: { id: "claude-code", name: "Claude Code", device: "Alex’s Mac" },
    ...over,
  });
  const during = Date.parse("2026-11-28T10:05:00.000Z");
  const after = Date.parse("2026-11-28T10:11:00.000Z");

  it("says where the card stands", () => {
    expect(approvalPageState(card(), during)).toBe("pending");
    expect(approvalPageState(card(), after)).toBe("expired");
    expect(approvalPageState(card({ expiresAt: null }), after)).toBe("pending");
    expect(approvalPageState(card({ status: "allowed", decision: "allow_once" }), after)).toBe("answered");
    expect(approvalPageState(card({ status: "expired" }), during)).toBe("expired");
    expect(approvalPageState(card({ status: "canceled" }), during)).toBe("canceled");
  });

  it("names who asks: a local session's agent on its device, or a run's agent", () => {
    expect(askerName(card())).toBe("Claude Code on Alex’s Mac");
    expect(askerName(card({ agent: null, run: { kind: "chat", chatId: "c1", taskId: null, agent: { id: "codex", name: "Codex" } } }))).toBe("Codex");
    expect(agentName(card())).toBe("Claude Code");
    expect(agentLogoId(card())).toBe("claude-code");
  });

  it("says what an answer did", () => {
    expect(answerTitle(card({ status: "allowed", decision: "allow_once" }))).toBe("You allowed it once");
    expect(answerTitle(card({ status: "allowed", decision: "always_allow" }))).toBe("You always allow it now");
    expect(answerTitle(card({ status: "denied", decision: "deny" }))).toBe("You said no");
    expect(answerLine(card({ status: "denied", decision: "deny", message: "Not that folder." }), "answered")).toBe("Claude Code was told: “Not that folder.”");
    expect(answerLine(card({ status: "allowed", decision: "always_allow" }), "answered")).toBe("Claude Code runs it now, and won't ask about this again.");
    expect(answerLine(card(), "expired")).toBe("Nobody answered in time, so it didn't run. Claude Code carried on without it.");
  });
});
