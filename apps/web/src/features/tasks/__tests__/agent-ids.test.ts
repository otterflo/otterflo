import { describe, expect, it } from "vitest";
// The registry the API builds the agents list from.
import { AGENTS, findAgent } from "../../../../../../packages/agent-registry/index.js";
import { connectLines } from "@/features/agent-connections/connect-lines";
import { BUILT_IN_AGENT_ID } from "@/lib/agents";

// Every source file of the web app, as text, without tests and generated code.
const sources = import.meta.glob<string>(["/src/**/*.{ts,tsx}", "!/src/**/__tests__/**", "!/src/**/*.gen.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
});

const registryIds = new Set(AGENTS.map((agent) => agent.id));

describe("agent ids in the web app", () => {
  it("reads the whole app", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    expect(Object.keys(sources).some((file) => file.endsWith("features/tasks/picker-state.ts"))).toBe(true);
  });

  it("hard-codes no assignee the registry doesn't list", () => {
    const assignees = Object.entries(sources).flatMap(([file, source]) =>
      [...source.matchAll(/["'`]agent:([a-z0-9][a-z0-9._-]*)["'`]/g)].map((match) => ({ file, id: match[1]! })),
    );
    for (const { file, id } of assignees) expect(registryIds.has(id), `${file}: agent:${id}`).toBe(true);
  });

  it("names no agent by its MCP client name, and Muse's logo only among the logos", () => {
    for (const [file, source] of Object.entries(sources)) {
      for (const wrong of ["claude-ai", "gemini-app"]) expect(source.includes(`"${wrong}"`), `${file} names ${wrong}`).toBe(false);
      if (!file.endsWith("lib/agents/logos.ts")) expect(source.includes('"meta-muse"'), `${file} names meta-muse`).toBe(false);
    }
    expect(findAgent("claude-ai")).toBeUndefined();
    expect(findAgent("gemini-app")).toBeUndefined();
    expect(findAgent("meta-muse")).toBeUndefined();
  });

  it("names only registry agents where it names one: the built-in agent and the connect commands", () => {
    expect(findAgent(BUILT_IN_AGENT_ID)?.kind).toBe("builtin");
    for (const line of connectLines("http://api.example.test", "w1", "acme")) expect(registryIds.has(line.agent), line.agent).toBe(true);
  });
});
