import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACME, appAt, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { skillKeys } from "../api";
import { skillFileNode } from "../skill-body";
import { ownChanges } from "../skill-history";
import { Difference, SkillLoader } from "../skill-page";
import type { SkillDetail } from "../types";

// The page editor is the browser's. What stands around it is a skill's own.
vi.mock("@/lib/lazy-part", () => ({ lazyPart: () => ({ value }: { value: string }) => value }));
vi.mock("@/features/files/use-file-actions", () => ({ useFileActions: () => ({}) }));
vi.mock("@/lib/storage/workspace-storage", async (whole) => {
  const { emptyTree } = await import("@/lib/tree/tree-state");
  return { ...(await whole<object>()), useTreeState: () => ({ ...emptyTree, loaded: true }), useWorkspaceStorage: () => null };
});

const skill = (own: Partial<SkillDetail> = {}): SkillDetail => ({
  id: "5a1f0000-0000-4000-8000-000000000001",
  title: "Client status update",
  name: "client-status-update",
  description: "Use this when a client asks where things stand.",
  scope: "workspace",
  team: null,
  project: null,
  path: "/Skills/Client status update",
  state: "on",
  listed: true,
  files: [],
  droppedKeys: [],
  source: { kind: "person", by: { userId: "u-sam", name: "Sam Taylor", agent: null }, importedFrom: null },
  scan: { status: "passed", findings: [], at: "2026-12-20T10:00:00Z" },
  usedTimes: 0,
  lastUsedAt: null,
  version: 3,
  updatedAt: "2026-12-20T10:00:00Z",
  updatedBy: null,
  url: "",
  canEdit: true,
  problem: null,
  instructions: "Say what is done.",
  frontMatter: {},
  findings: [],
  ...own,
});

beforeEach(() => void vi.stubGlobal("localStorage", memoryStorage()));
afterEach(() => void vi.unstubAllGlobals());

async function page(own?: Partial<SkillDetail>) {
  const app = await appAt("/w/acme/skills/client-status-update-5a1f0000000040008000000000000001");
  const shown = skill(own);
  app.queryClient.setQueryData(skillKeys.detail(ACME, shown.id), shown);
  return app.drawn(createElement(SkillLoader, { skillId: shown.id, fresh: false }));
}

describe("a skill's page", () => {
  it("has its title, when to use it, its words and who gets it", async () => {
    const markup = await page();
    expect(markup).toContain("Client status update");
    expect(markup).toContain("Use this when a client asks where things stand.");
    expect(markup).toContain("Say what is done.");
    expect(markup).toContain("Everyone in Acme");
    expect(markup).toMatch(/role="switch"[^>]*aria-checked="true"|aria-checked="true"[^>]*role="switch"/);
  });

  it("draws one nobody is known to have changed", async () => {
    expect(await page({ updatedBy: null })).toContain("Changed by Someone");
  });

  it("only reads for who can't change it", async () => {
    const markup = await page({ canEdit: false });
    expect(markup).not.toContain('role="switch"');
    expect(markup.match(/<textarea[^>]*readonly/gi)).toHaveLength(2);
  });

  it("says everything its check held it for, and only who can change it can turn it on", async () => {
    const held: Partial<SkillDetail> = {
      state: "held",
      findings: [
        { check: "agent_controls", severity: "held", message: "It tells the agent to hide something from its person.", path: "SKILL.md", line: 11 },
        { check: "fetch_and_run", severity: "held", message: "It downloads something and runs it.", path: "run.sh", line: null },
      ],
    };
    const markup = await page(held);
    expect(markup).toContain("It tells the agent to hide something from its person.");
    expect(markup).toContain("SKILL.md, line 11");
    expect(markup).toContain("It downloads something and runs it.");
    expect(markup).toContain("Turn on anyway");
    expect(await page({ ...held, canEdit: false })).not.toContain("Turn on anyway");
  });
});

describe("the file a skill without a folder is written in", () => {
  it("has no versions to ask the file storage for", () => {
    expect(skillFileNode(skill({ version: 7 })).version).toBe(1);
  });
});

describe("the History of a skill without a folder", () => {
  it("has the newest first, in History's words", () => {
    const by = { userId: "u-sam", name: "Sam Taylor", agent: null };
    const lines = ownChanges(
      [
        { version: 1, at: "2026-12-01T10:00:00Z", by, reason: null },
        { version: 2, at: "2026-12-02T10:00:00Z", by: { ...by, agent: { id: "otterflo", name: "Otterflo" } }, reason: "added “check the date”" },
        { version: 3, at: "2026-12-03T10:00:00Z", by: null, reason: "Restored version 1" },
        { version: 4, at: "2026-12-04T10:00:00Z", by, reason: null },
      ],
      "u-sam",
    );
    expect(lines.map(({ version, title, by }) => [version, title, by.text])).toEqual([
      [4, "Changed it", "You"],
      [3, "Went back to an earlier version", "Someone"],
      [2, "Added “check the date”", "Otterflo, for you"],
      [1, "Made it", "You"],
    ]);
  });
});

describe("an update from the repository", () => {
  it("puts new and old lines on their grounds, and not the files' names", async () => {
    const app = await appAt("/w/acme/skills");
    const markup = app.drawn(createElement(Difference, { diff: "--- a/SKILL.md\n+++ b/SKILL.md\n-Old\n+New\n Same" }));
    expect(markup.match(/bg-diff-added/g)).toHaveLength(1);
    expect(markup.match(/bg-diff-removed/g)).toHaveLength(1);
  });
});
