import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { SkillSaver, type SkillWords } from "../skill-saver";
import type { Skill, SkillDetail } from "../types";

/** A skill on a server, with someone else who can write in it too. */
function server() {
  const skill = { version: 1, title: "Follow up", description: "Use this after a call", instructions: "One" } as SkillDetail;
  const sent: SkillWords[] = [];
  const now = { skill, sent, down: false, taken: "" };
  const saver = new SkillSaver({ ...skill }, {
    read: async () => ({ ...now.skill }),
    patch: async (words, baseVersion) => {
      sent.push(words);
      if (now.down) throw new Error("No connection");
      if (baseVersion !== now.skill.version) throw refused("version");
      if (words.title && words.title === now.taken) throw refused("title");
      now.skill = { ...now.skill, ...words, version: now.skill.version + 1 };
      return { ...now.skill } as Skill;
    },
    onFailed: vi.fn(),
  });
  const theySave = (words: SkillWords) => (now.skill = { ...now.skill, ...words, version: now.skill.version + 1 });
  return { now, saver, sent, theySave };
}
const refused = (message: string) => new ApiError("api", 409, "conflict", message);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("what is written on a skill's page", () => {
  it("is saved a moment after the last word", async () => {
    const { saver, now, sent } = server();
    saver.change({ instructions: "One t" });
    saver.change({ instructions: "One two" });
    expect(saver.state().status).toBe("saving");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent).toEqual([{ instructions: "One two" }]);
    expect(now.skill.instructions).toBe("One two");
    expect(saver.state().status).toBe("saved");
    expect(saver.waits).toBe(false);
  });

  it("isn't taken back by an answer that is older than the save", async () => {
    const { saver, now } = server();
    const old = { ...now.skill };
    saver.change({ instructions: "One two" });
    await saver.flush();
    saver.see(old);
    expect(saver.state().shown.instructions).toBe("One two");
  });

  it("stays with what someone else changed in another part of it", async () => {
    const { saver, now, theySave } = server();
    saver.change({ instructions: "Mine" });
    theySave({ description: "Theirs" });
    await saver.flush();
    expect(now.skill).toMatchObject({ instructions: "Mine", description: "Theirs" });
    expect(saver.state()).toMatchObject({ status: "saved", shown: { instructions: "Mine", description: "Theirs" } });
  });

  it("waits for a choice when someone else wrote in the same text, and is never lost meanwhile", async () => {
    const { saver, now, sent, theySave } = server();
    saver.change({ instructions: "Mine" });
    theySave({ instructions: "Theirs" });
    await saver.flush();
    expect(saver.state()).toMatchObject({ status: "clash", shown: { instructions: "Mine" } });
    saver.change({ instructions: "Mine, longer" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(1);
    expect(now.skill.instructions).toBe("Theirs");
    await saver.keepMine();
    expect(now.skill.instructions).toBe("Mine, longer");
    expect(saver.state().status).toBe("saved");
  });

  it("can be left for theirs, and brought back", async () => {
    const { saver, now, theySave } = server();
    saver.change({ instructions: "Mine" });
    theySave({ instructions: "Theirs" });
    await saver.flush();
    const mine = saver.showTheirs();
    expect(saver.state()).toMatchObject({ status: "saved", shown: { instructions: "Theirs" } });
    saver.change(mine);
    await saver.flush();
    expect(now.skill.instructions).toBe("Mine");
  });

  it("is tried again by itself when a save failed, and says so once", async () => {
    const { saver, now } = server();
    now.down = true;
    saver.change({ instructions: "Offline" });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(saver.state()).toMatchObject({ status: "unsaved", shown: { instructions: "Offline" } });
    expect(saver.deps.onFailed).toHaveBeenCalledTimes(1);
    now.down = false;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(now.skill.instructions).toBe("Offline");
    expect(saver.state().status).toBe("saved");
  });

  it("saves the text also when the title is taken", async () => {
    const { saver, now } = server();
    now.taken = "Taken";
    saver.change({ title: "Taken", instructions: "Two" });
    await saver.flush();
    expect(now.skill).toMatchObject({ title: "Follow up", instructions: "Two" });
    expect(saver.state()).toMatchObject({ status: "unsaved", shown: { title: "Taken" } });
    saver.change({ title: "Free" });
    await saver.flush();
    expect(now.skill.title).toBe("Free");
  });
});
