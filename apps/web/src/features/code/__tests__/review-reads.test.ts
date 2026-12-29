import { describe, expect, it, vi } from "vitest";
import { BRANCH_SET, COMMITS } from "@/features/github/changes/fixtures";
import { ALEX, COMMITS as ON_GITHUB, OTTERFLO_FOR_ALEX } from "@/features/github/pull/fixtures";

vi.mock("@/lib/api", () => ({ api: {} }));
const { branchCommit, conversationOf, movedOn, pullCommit } = await import("../review-reads");

const from = { chatId: null, taskId: null };

describe("the conversation a change came from", () => {
  it("is the task's or the chat's, and nobody's for someone who can't open it", () => {
    expect(conversationOf({ ...from, taskId: "ACME-142", chatId: "chat-1" }, "ws")).toEqual({ kind: "task", taskId: "ACME-142", workspaceId: "ws" });
    expect(conversationOf({ ...from, chatId: "chat-1" }, "ws")).toEqual({ kind: "chat", chatId: "chat-1" });
    expect(conversationOf(from, "ws")).toBeNull();
    expect(conversationOf(null, "ws")).toBeNull();
  });
});

describe("work that isn't in the pull request yet", () => {
  const { files } = BRANCH_SET;
  const whole = { pushed: false, files };
  it("is said when a file differs, is missing, or was taken back since", () => {
    expect(movedOn(whole, { files, moreFiles: null })).toBe(false);
    expect(movedOn(whole, { files: files.map((file, index) => (index === 0 ? { ...file, newSha: "another" } : file)), moreFiles: null })).toBe(true);
    expect(movedOn(whole, { files: files.slice(1), moreFiles: null })).toBe(true);
    expect(movedOn({ pushed: false, files: files.slice(1) }, { files, moreFiles: null })).toBe(true);
  });

  it("is said of nothing else: not when it was pushed, not while something is still read, not for files GitHub left out", () => {
    expect(movedOn({ pushed: true, files: files.slice(1) }, { files, moreFiles: null })).toBe(false);
    expect(movedOn(undefined, { files, moreFiles: null })).toBe(false);
    expect(movedOn(whole, undefined)).toBe(false);
    expect(movedOn(whole, { files: files.slice(1), moreFiles: { count: 1, additions: 1, deletions: 0 } })).toBe(false);
  });
});

describe("a commit in the list", () => {
  it("says an agent by the agent, and a person by their name, from either side", () => {
    expect(COMMITS.map(branchCommit).map((commit) => [commit.by?.agent?.name ?? commit.by?.name, commit.pushed])).toEqual(COMMITS.map((commit) => [commit.author.agent?.name ?? commit.author.name, commit.pushed]));
    const [commit] = ON_GITHUB;
    expect(pullCommit({ ...commit!, author: OTTERFLO_FOR_ALEX }).by).toEqual({ name: "Otterflo", agent: { id: OTTERFLO_FOR_ALEX.agent!.id, name: "Otterflo" } });
    expect(pullCommit({ ...commit!, author: ALEX }).by).toEqual({ name: "Alex Morgan", agent: null });
    expect(pullCommit({ ...commit!, author: null })).toMatchObject({ by: null, pushed: true, newToYou: false });
  });
});
