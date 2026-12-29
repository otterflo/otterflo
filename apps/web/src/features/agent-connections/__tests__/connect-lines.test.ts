import { describe, expect, it } from "vitest";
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
