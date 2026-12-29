import { describe, expect, it } from "vitest";
import { at, pathIn } from "@/lib/links";
import { changeFrom, changeTab, parseTurn, pullNumber, turnParam } from "../address";

const ID = "4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b";
const HEX = "4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b";

describe("a change's address", () => {
  it("has the repository's name to read, and its id to find it by", () => {
    expect(pathIn("acme", at.pull({ id: ID, repo: "acme/api" }, 318))).toBe(`/w/acme/repos/acme-api-${HEX}/pulls/318`);
    // Before the repositories are known: the id alone, which still opens it.
    expect(pathIn("acme", at.pull({ id: ID }, 318))).toBe(`/w/acme/repos/${HEX}/pulls/318`);
    expect(pathIn("acme", at.pull({ id: ID, repo: "acme/api" }, 318, "files"))).toBe(`/w/acme/repos/acme-api-${HEX}/pulls/318/files`);
  });

  it("names the task or the chat while there is no pull request, and finds it again", () => {
    const mount = { id: ID, repo: "acme-app" };
    const chatId = "68152bb3-8f47-4e2b-b5e9-a6b2f6a98882";
    expect(pathIn("acme", at.branch(mount, { taskId: "ACME-142" }))).toBe(`/w/acme/repos/acme-app-${HEX}/changes/ACME-142`);
    expect(pathIn("acme", at.branch(mount, { chatId }, "turns"))).toBe(`/w/acme/repos/acme-app-${HEX}/changes/68152bb38f474e2bb5e9a6b2f6a98882/turns`);
    expect(changeFrom("ACME-142")).toEqual({ taskId: "ACME-142", chatId: null });
    expect(changeFrom("68152bb38f474e2bb5e9a6b2f6a98882")).toEqual({ chatId, taskId: null });
    expect(["", "ACME", "ACME-", "142", "slow customer list", "68152bb3", null, undefined].map(changeFrom)).toEqual(Array(8).fill(null));
  });

  it("takes a number that GitHub could have given, and nothing else", () => {
    expect(["318", "0", "31a", "-3", "", null, undefined, "12345678901"].map(pullNumber)).toEqual([318, null, null, null, null, null, null, null]);
  });

  it("knows the pages after it", () => {
    expect([undefined, "files", "turns", "checks", "commits", "reviews"].map(changeTab)).toEqual(["conversation", "files", "turns", "checks", "commits", null]);
  });
});

describe("a turn in an address", () => {
  it("comes back as it went", () => {
    const turn = { runId: "9f2c1d1a-4b7e-4c1f-9a53-0f6b4f6f1c11", turn: 3 };
    expect(parseTurn(turnParam(turn))).toEqual(turn);
  });

  it("is nothing when the address holds something else", () => {
    for (const text of [undefined, null, "", "run", "run:", ":3", "run:x", "run:1:2", "a b:1", "run:-1"]) expect(parseTurn(text)).toBeNull();
  });
});
