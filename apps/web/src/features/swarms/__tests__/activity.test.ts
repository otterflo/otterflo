import { describe, expect, it } from "vitest";
import { groupVersions } from "@/features/files/history";
import type { Version } from "@/lib/storage/types";
import { agentWho, authorWithLead, leadStartLine, readLead } from "../activity";
import { startedByText } from "../words";

const OPENCODE = { id: "opencode", name: "OpenCode" };
const CLAUDE = { id: "claude-code", name: "Claude Code" };

const version = (n: number, by: Partial<Version["createdBy"]>, at: string): Version =>
  ({
    version: n,
    size: 10,
    contentHash: `h${n}`,
    createdAt: at,
    restoredFrom: null,
    createdBy: { userId: "u-alex", name: "Alex Morgan", agent: null, runId: null, ...by },
  }) as Version;

describe("activity lines for an agent another agent started", () => {
  it("say who started it, for whom", () => {
    expect(startedByText("OpenCode", "Claude Code", "Alex Morgan")).toBe("OpenCode, started by Claude Code for Alex Morgan");
    expect(authorWithLead({ name: "Alex Morgan", agent: OPENCODE }, CLAUDE)).toBe("OpenCode, started by Claude Code for Alex");
    expect(authorWithLead({ name: "Alex Morgan", agent: OPENCODE, device: "Alex's Mac" }, CLAUDE)).toBe("OpenCode on Alex's Mac, started by Claude Code");
  });

  it("read as before when no agent started it, or the reader can't see its run", () => {
    expect(authorWithLead({ name: "Alex Morgan", agent: OPENCODE }, null)).toBe("OpenCode for Alex");
    expect(authorWithLead({ name: "Alex Morgan", agent: null }, CLAUDE)).toBe("Alex Morgan");
    expect(authorWithLead({ name: "Alex Morgan", agent: CLAUDE, device: "Alex's Mac" }, undefined)).toBe("Claude Code on Alex's Mac");
  });

  it("fit the task's activity lines", () => {
    expect(agentWho("OpenCode", CLAUDE)).toBe("OpenCode, started by Claude Code,");
    expect(agentWho("OpenCode", null)).toBe("OpenCode");
    expect(leadStartLine(CLAUDE, "OpenCode", "Alex Morgan")).toEqual({ who: "Claude Code", text: "started OpenCode for Alex" });
  });

  it("read the API's lead defensively", () => {
    expect(readLead({ agent: CLAUDE })).toEqual(CLAUDE);
    expect(readLead({ agent: { name: "Claude Code" } })).toEqual({ id: "", name: "Claude Code" });
    expect(readLead(null)).toBeNull();
    expect(readLead({ agent: { id: "x", name: " " } })).toBeNull();
    expect(readLead("Claude Code")).toBeNull();
  });
});

describe("a file's history with agents agents started", () => {
  const now = new Date("2026-12-06T12:00:00.000Z");
  const leads: Record<string, typeof CLAUDE> = { "run-13": CLAUDE };
  const leadOf = (runId: string | null | undefined) => (runId ? (leads[runId] ?? null) : null);

  it("names the lead on the row, and keeps a helper's edits apart from the same agent's own", () => {
    const sections = groupVersions(
      [
        version(1, {}, "2026-12-06T09:00:00.000Z"),
        // OpenCode on its own run, then OpenCode as an agent Claude Code started: same agent, same person.
        version(2, { agent: OPENCODE, runId: "run-7" }, "2026-12-06T11:00:00.000Z"),
        version(3, { agent: OPENCODE, runId: "run-13" }, "2026-12-06T11:05:00.000Z"),
        version(4, { agent: OPENCODE, runId: "run-13" }, "2026-12-06T11:10:00.000Z"),
      ],
      now,
      leadOf,
    );
    expect(sections[0]!.groups.map((group) => [group.author, group.versions.length])).toEqual([
      ["OpenCode, started by Claude Code for Alex", 2],
      ["OpenCode for Alex", 1],
      ["Alex Morgan", 1],
    ]);
  });

  it("groups as before without leads", () => {
    const sections = groupVersions(
      [version(2, { agent: OPENCODE, runId: "run-7" }, "2026-12-06T11:00:00.000Z"), version(3, { agent: OPENCODE, runId: "run-13" }, "2026-12-06T11:05:00.000Z")],
      now,
    );
    expect(sections[0]!.groups.map((group) => [group.author, group.versions.length])).toEqual([["OpenCode for Alex", 2]]);
  });
});
