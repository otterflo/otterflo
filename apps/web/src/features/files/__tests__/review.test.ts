import { describe, expect, it } from "vitest";
import type { Version } from "@/lib/storage/types";
import { changedLines, diffSheet, diffTextHunks } from "../diff";
import { FilesStore } from "../files-store";
import { keepVersion, parseKept, pendingAgentChanges, showsAgentEdit } from "../review";

const alex = { userId: "u_alex", name: "Alex Morgan", agent: null };
const claude = { userId: "u_alex", name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" } };
const codex = { userId: "u_dana", name: "Dana Brooks", agent: { id: "codex", name: "Codex" } };

function version(n: number, createdBy: Version["createdBy"], restoredFrom: number | null = null): Version {
  return {
    nodeId: "plan",
    version: n,
    size: 10,
    contentHash: "a".repeat(64),
    createdAt: `2026-11-21T10:0${n}:00.000Z`,
    createdBy,
    restoredFrom,
  };
}

describe("an agent's changes waiting for review", () => {
  it("are the newest versions by one agent, back to the version before them", () => {
    const changes = pendingAgentChanges([version(4, claude), version(3, claude), version(2, alex), version(1, alex)], null);
    expect(changes?.agent.name).toBe("Claude Code");
    expect(changes?.versions.map((v) => v.version)).toEqual([4, 3]);
    expect(changes?.baseVersion).toBe(2);
    expect(changes?.latestVersion).toBe(4);
  });

  it("stop at another agent or person", () => {
    const changes = pendingAgentChanges([version(3, claude), version(2, codex), version(1, alex)], null);
    expect(changes?.versions.map((v) => v.version)).toEqual([3]);
    expect(changes?.baseVersion).toBe(2);
  });

  it("are none when a person made the newest version, as after a Rewind", () => {
    expect(pendingAgentChanges([version(3, alex, 1), version(2, claude), version(1, alex)], null)).toBeNull();
    expect(pendingAgentChanges([], null)).toBeNull();
  });

  it("are none once kept, and start after the kept version when the agent writes again", () => {
    const versions = [version(3, claude), version(2, claude), version(1, alex)];
    expect(pendingAgentChanges(versions, 3)).toBeNull();
    const later = pendingAgentChanges([version(4, claude), ...versions], 3);
    expect(later?.versions.map((v) => v.version)).toEqual([4]);
    expect(later?.baseVersion).toBe(3);
  });

  it("have no base when the agent made the file: Rewind deletes it", () => {
    expect(pendingAgentChanges([version(2, claude), version(1, claude)], null)?.baseVersion).toBeNull();
  });

  it("count Claude Code's changes from the desktop app as the agent's, whatever the device", () => {
    const onMac = { ...claude, device: "Alex's Mac" };
    const changes = pendingAgentChanges([version(4, onMac), version(3, claude), version(2, onMac), version(1, alex)], null);
    expect(changes?.agent.id).toBe("claude-code");
    expect(changes?.versions.map((v) => v.version)).toEqual([4, 3, 2]);
    expect(changes?.baseVersion).toBe(1);
    expect(changes?.device).toBe("Alex's Mac");
    expect(pendingAgentChanges([version(2, claude), version(1, alex)], null)?.device).toBeNull();
    // A person's own change on the Mac is still theirs: nothing to review.
    expect(pendingAgentChanges([version(2, { ...alex, device: "Alex's Mac" }), version(1, onMac)], null)).toBeNull();
  });

  it("sort versions themselves", () => {
    expect(pendingAgentChanges([version(1, alex), version(2, claude)], null)?.baseVersion).toBe(1);
  });
});

describe("whose Keep and Rewind they are", () => {
  it("are only the person's the agent worked for: anyone else gets no bar, and nor do changes they kept or rewound", () => {
    const versions = [version(3, claude), version(2, alex), version(1, alex)];
    // Claude Code worked for Alex: Alex reviews it, Sam doesn't.
    expect(pendingAgentChanges(versions, null, "u_alex")?.latestVersion).toBe(3);
    expect(pendingAgentChanges(versions, null, "u_sam")).toBeNull();
    // Kept or rewound at version 3 (on any device): nothing left for Alex either.
    expect(pendingAgentChanges(versions, 3, "u_alex")).toBeNull();
    const file = { kind: "file", version: 3, updatedBy: claude };
    expect(showsAgentEdit(file, null, "u_alex")).toBe(true);
    expect(showsAgentEdit(file, null, "u_sam")).toBe(false);
    expect(showsAgentEdit(file, 3, "u_alex")).toBe(false);
    // Without a viewer, the dot still says an agent changed it.
    expect(showsAgentEdit(file, null)).toBe(true);
  });
});

describe("the agent-edited dot", () => {
  it("shows for files an agent changed last, until kept", () => {
    const file = { kind: "file", version: 4, updatedBy: claude };
    expect(showsAgentEdit(file, null)).toBe(true);
    expect(showsAgentEdit(file, 3)).toBe(true);
    expect(showsAgentEdit(file, 4)).toBe(false);
    expect(showsAgentEdit({ ...file, updatedBy: alex }, null)).toBe(false);
    expect(showsAgentEdit({ kind: "folder", version: null, updatedBy: claude }, null)).toBe(false);
  });
});

describe("keeping", () => {
  it("only moves forward", () => {
    const kept = keepVersion({}, "plan", 4);
    expect(kept).toEqual({ plan: 4 });
    expect(keepVersion(kept, "plan", 3)).toBe(kept);
    expect(keepVersion(kept, "plan", 5)).toEqual({ plan: 5 });
  });

  it("reads stored values defensively", () => {
    expect(parseKept({ plan: 4, bad: "x", zero: 0, half: 1.5 })).toEqual({ plan: 4 });
    expect(parseKept(null)).toEqual({});
    expect(parseKept([1, 2])).toEqual({});
  });

  it("is remembered per workspace in the files store", () => {
    const store = new FilesStore("ws-keep");
    store.keep("plan", 4);
    store.keep("plan", 2);
    expect(store.getSnapshot().kept).toEqual({ plan: 4 });
  });
});

describe("what changed in text", () => {
  const before = "# Plan\n\nGoals\n\n- one\n- two\n";

  it("finds added lines", () => {
    const after = `${before}\n## Risks\n\nChurn rose.\n`;
    const hunks = diffTextHunks(before, after);
    expect(hunks).toEqual([{ start: 7, lines: 4, added: 4, removed: 0 }]);
    expect([...changedLines(hunks)]).toEqual([7, 8, 9, 10]);
  });

  it("joins a removal and its replacement into one change", () => {
    const after = "# Plan\n\nGoals\n\n- one\n- three\n";
    expect(diffTextHunks(before, after)).toEqual([{ start: 6, lines: 1, added: 1, removed: 1 }]);
  });

  it("marks a pure removal at the line that followed it", () => {
    const after = "# Plan\n\n- one\n- two\n";
    expect(diffTextHunks(before, after)).toEqual([{ start: 3, lines: 0, added: 0, removed: 2 }]);
  });

  it("counts separate changes separately, and nothing for the same text", () => {
    const after = "# Plan 2\n\nGoals\n\n- one\n- two\n- four\n";
    expect(diffTextHunks(before, after).map((hunk) => hunk.start)).toEqual([1, 7]);
    expect(diffTextHunks(before, before)).toEqual([]);
  });

  it("makes one change of edits with only blank lines between them", () => {
    const risks = "# Risks\n\nChurn rose.\n\nCalls before launch.\n";
    const after = "# Risks\n\nChurn rose to 4.2%.\n\nCalls by December 5.\n";
    const hunks = diffTextHunks(risks, after);
    expect(hunks).toEqual([{ start: 3, lines: 3, added: 2, removed: 2 }]);
    expect([...changedLines(hunks)]).toEqual([3, 4, 5]);
  });
});

describe("what changed in a sheet", () => {
  const header = ["Account", "Owner", "Health"];
  const before = [header, ["Ferro & Sons", "Sam", ""], ["Halcyon Labs", "Dana", ""], ["Morrow & Co", "Sam", ""]];

  it("finds the changed cells of changed rows", () => {
    const after = [header, ["Ferro & Sons", "Sam", "At risk"], ["Halcyon Labs", "Dana", "Healthy"], ["Morrow & Co", "Sam", ""]];
    const changes = diffSheet(before, after);
    expect([...changes.cells]).toEqual(["1:2", "2:2"]);
    expect(changes.count).toBe(2);
    expect(changes.hunks).toEqual([{ row: 1, rows: 2 }]);
  });

  it("marks only the new row when one is inserted, not the rows under it", () => {
    const after = [header, ["Ferro & Sons", "Sam", ""], ["Quarry Labs", "Sam", "At risk"], ["Halcyon Labs", "Dana", ""], ["Morrow & Co", "Sam", ""]];
    const changes = diffSheet(before, after);
    expect([...changes.cells]).toEqual(["2:0", "2:1", "2:2"]);
    expect(changes.hunks).toEqual([{ row: 2, rows: 1 }]);
  });

  it("counts removed rows", () => {
    const after = [header, ["Ferro & Sons", "Sam", ""]];
    const changes = diffSheet(before, after);
    expect(changes.cells.size).toBe(0);
    expect(changes.count).toBe(2);
  });
});

describe("keep and rewind, end to end", () => {
  it("Rewind restores the base, which leaves nothing to review; Keep records the newest version", async () => {
    // A tiny stand-in for the storage service's versions and restore.
    const versions: Version[] = [version(2, alex), version(1, alex)];
    const restore = (to: number) => versions.unshift({ ...version(versions.length + 1, alex, to) });

    versions.unshift(version(3, claude));
    const pending = pendingAgentChanges(versions, null);
    expect(pending?.baseVersion).toBe(2);

    restore(pending!.baseVersion!);
    expect(versions[0]).toMatchObject({ version: 4, restoredFrom: 2, createdBy: alex });
    expect(pendingAgentChanges(versions, null)).toBeNull();

    versions.unshift(version(5, claude));
    const store = new FilesStore("ws-flow");
    const again = pendingAgentChanges(versions, store.getSnapshot().kept.plan ?? null);
    expect(again?.latestVersion).toBe(5);
    store.keep("plan", again!.latestVersion);
    expect(pendingAgentChanges(versions, store.getSnapshot().kept.plan ?? null)).toBeNull();
  });
});
