import { describe, expect, it, vi } from "vitest";
import type { Version } from "@/lib/storage/types";
import { answerRewindAsk, currentRewindAsk, keepAllFiles, rewindAllFiles, rewindSummary, type ReviewDeps, type RewindAsk } from "../review-actions";
import type { ReviewFile } from "../to-review";
import { ALEX, fileNode } from "./helpers";

const CLAUDE = { id: "claude-code", name: "Claude Code" };

const file = (id: string, name: string, version: number): ReviewFile => {
  const node = fileNode(id, `/Marketing/${name}`, { ...ALEX, agent: CLAUDE, runId: "run-1" }, version);
  return { nodeId: id, node, name, path: node.path, version, agent: CLAUDE, runId: "run-1", device: null, updatedAt: node.updatedAt };
};
const version = (nodeId: string, number: number, agent: boolean): Version => ({
  nodeId,
  version: number,
  size: 10,
  contentHash: `h${number}`,
  createdAt: "2026-12-03T09:00:00.000Z",
  createdBy: { userId: ALEX.userId, name: ALEX.name, agent: agent ? CLAUDE : null, runId: agent ? "run-1" : null },
});

const EMAILS = file("n-emails", "emails.md", 3);
const SUBJECTS = file("n-subjects", "subject lines.md", 2);
/** The agent made this one: its only version is the agent's. */
const NEW = file("n-new", "launch checklist.md", 1);

const VERSIONS: Record<string, Version[]> = {
  "n-emails": [version("n-emails", 1, false), version("n-emails", 2, true), version("n-emails", 3, true)],
  "n-subjects": [version("n-subjects", 1, false), version("n-subjects", 2, true)],
  "n-new": [version("n-new", 1, true)],
};

function deps(): ReviewDeps & { [K in keyof ReviewDeps]: ReturnType<typeof vi.fn> } {
  return {
    keepMany: vi.fn(),
    record: vi.fn(async () => 1),
    versions: vi.fn(async (nodeId: string) => VERSIONS[nodeId] ?? []),
    reviewed: vi.fn(() => null),
    restore: vi.fn(async () => true),
    remove: vi.fn(async () => true),
    read: vi.fn(async () => ({ blob: new Blob(["- [ ] Book the venue"]), mediaType: "text/markdown" })),
    recreate: vi.fn(async () => true),
  } as never;
}
function notifier() {
  const notify = Object.assign(vi.fn(), { success: vi.fn() });
  return notify;
}

describe("Keep all", () => {
  it("marks every listed file kept in one write, then records each on the server", () => {
    const d = deps();
    const notify = notifier();
    expect(keepAllFiles([EMAILS, SUBJECTS, NEW], d, notify)).toBe(3);
    expect(d.keepMany).toHaveBeenCalledTimes(1);
    expect(d.keepMany).toHaveBeenCalledWith([
      { nodeId: "n-emails", version: 3 },
      { nodeId: "n-subjects", version: 2 },
      { nodeId: "n-new", version: 1 },
    ]);
    expect(d.record).toHaveBeenCalledTimes(1);
    expect(d.record.mock.calls[0]![0]).toEqual([
      { nodeId: "n-emails", version: 3, decision: "kept", agent: CLAUDE },
      { nodeId: "n-subjects", version: 2, decision: "kept", agent: CLAUDE },
      { nodeId: "n-new", version: 1, decision: "kept", agent: CLAUDE },
    ]);
    expect(notify.success).toHaveBeenCalledWith("Kept 3 files");
  });
});

describe("Rewind all", () => {
  it("puts each file back to its version from before the agent, with one toast and an Undo", async () => {
    const d = deps();
    const notify = notifier();
    const ask = vi.fn();
    const result = await rewindAllFiles([EMAILS, SUBJECTS], d, notify, ask);
    // Nothing to delete: no question.
    expect(ask).not.toHaveBeenCalled();
    expect(d.restore.mock.calls).toEqual([
      ["n-emails", 1],
      ["n-subjects", 1],
    ]);
    expect(d.remove).not.toHaveBeenCalled();
    expect(result).toMatchObject({ rewound: 2, deleted: 0, failed: 0 });
    expect(d.keepMany).toHaveBeenCalledWith([
      { nodeId: "n-emails", version: 3 },
      { nodeId: "n-subjects", version: 2 },
    ]);
    expect(d.record).toHaveBeenCalledWith([
      { nodeId: "n-emails", version: 3, decision: "rewound", agent: CLAUDE, rewoundTo: 1 },
      { nodeId: "n-subjects", version: 2, decision: "rewound", agent: CLAUDE, rewoundTo: 1 },
    ]);
    expect(notify).toHaveBeenCalledTimes(1);
    const [message, options] = notify.mock.calls[0] as [string, { action: { label: string; onClick: () => void } }];
    expect(message).toBe("Rewound 2 files");
    expect(options.action.label).toBe("Undo");

    // Undo brings the agent's versions back.
    d.restore.mockClear();
    options.action.onClick();
    await vi.waitFor(() => expect(d.restore).toHaveBeenCalledTimes(2));
    expect(d.restore.mock.calls).toEqual([
      ["n-emails", 3],
      ["n-subjects", 2],
    ]);
  });

  it("asks once, naming the files the agent made, before it deletes them", async () => {
    const d = deps();
    const notify = notifier();
    const asked: RewindAsk[] = [];
    const done = rewindAllFiles([EMAILS, NEW], d, notify, (question) => asked.push(question));
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0]!.files).toBe(2);
    expect(asked[0]!.created.map((each) => each.name)).toEqual(["launch checklist.md"]);
    // Nothing happens before the answer.
    expect(d.restore).not.toHaveBeenCalled();
    expect(d.remove).not.toHaveBeenCalled();

    asked[0]!.confirm();
    const result = await done;
    expect(d.restore).toHaveBeenCalledWith("n-emails", 1);
    // Read first, so Undo can make it again; then deleted.
    expect(d.read).toHaveBeenCalledWith("n-new");
    expect(d.remove).toHaveBeenCalledWith("n-new");
    expect(result).toMatchObject({ rewound: 2, deleted: 1 });
    const [message, options] = notify.mock.calls[0] as [string, { action: { onClick: () => void } }];
    expect(message).toBe("Rewound 1 file and deleted 1 the agent made");

    options.action.onClick();
    await vi.waitFor(() => expect(d.recreate).toHaveBeenCalledTimes(1));
    expect(d.recreate.mock.calls[0]![0]).toMatchObject({ parentId: "folder-1", name: "launch checklist.md", mediaType: "text/markdown" });
    expect(d.restore).toHaveBeenLastCalledWith("n-emails", 3);
  });

  it("does nothing when the person cancels the question", async () => {
    const d = deps();
    const done = rewindAllFiles([NEW], d, notifier());
    await vi.waitFor(() => expect(currentRewindAsk()).not.toBeNull());
    answerRewindAsk(false);
    expect(await done).toBeNull();
    expect(d.remove).not.toHaveBeenCalled();
    expect(currentRewindAsk()).toBeNull();
  });

  it("goes on past a file it couldn't rewind, and says how it went", () => {
    expect(rewindSummary({ rewound: 0, deleted: 0, failed: 2 })).toBe("Couldn't rewind the files");
    expect(rewindSummary({ rewound: 1, deleted: 0, failed: 1 })).toBe("Rewound 1 file");
    expect(rewindSummary({ rewound: 2, deleted: 2, failed: 0 })).toBe("Deleted the 2 files the agent made");
  });
});
