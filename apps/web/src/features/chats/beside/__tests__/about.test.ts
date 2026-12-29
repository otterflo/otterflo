import { beforeEach, describe, expect, it, vi } from "vitest";
import { aboutForTests as said, useAbout, useChatFolder, usePageAbout, usePointedAt, type About } from "../about";
import { appAt, chatId, memoryStorage } from "./app-at";

/** What the next message is about: which of the page's words count, and what × takes away. */

const task: About = { kind: "task", id: "MKT-12", label: "Find leads" };
const design: About = { kind: "node", id: "d-1", label: "Invite screen" };
const layer = (id: string, label: string): About => ({ ...design, label: `${label} in Invite screen`, parts: [{ kind: "layer", label, id }] });
const label = () => said.get()?.label ?? null;

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  said.reset();
});

describe("what a message is about", () => {
  it("is the page's own thing, until something on it is pointed at", () => {
    const [page, pointed] = [said.entry("page"), said.entry("pointed")];
    said.say(page, design);
    expect(label()).toBe("Invite screen");
    said.say(pointed, layer("l1", "Headline"));
    expect(label()).toBe("Headline in Invite screen");
    said.say(pointed, null);
    expect(label()).toBe("Invite screen");
  });

  it("is the thing drawn last when there are two, and the other when that goes", () => {
    const [outer, inner] = [said.entry("page"), said.entry("page")];
    said.say(inner, design);
    said.say(outer, task);
    expect(label()).toBe("Invite screen");
    said.leave(inner);
    expect(label()).toBe("Find leads");
    said.leave(outer);
    expect(said.get()).toBeNull();
  });

  it("follows the person from a task to a design to a board, and never says what they left", () => {
    const board = said.entry("page");
    const onTask = said.entry("page");
    said.say(onTask, task);
    said.leave(onTask);
    const onDesign = said.entry("page");
    said.say(onDesign, design);
    expect(label()).toBe("Invite screen");
    said.leave(onDesign);
    said.say(board, null, "marketing");
    expect(said.get()).toBeNull();
    expect(said.folder()).toBe("marketing");
  });
});

describe("× on the chip", () => {
  it("takes what was pointed at first, and the page lets go of it, then the page's own thing", () => {
    const [page, pointed] = [said.entry("page"), said.entry("pointed")];
    const onClear = vi.fn();
    said.say(page, design);
    said.say(pointed, { ...layer("l1", "Headline"), onClear });
    said.clear();
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(label()).toBe("Invite screen");
    said.clear();
    expect(said.get()).toBeNull();
    // Nothing left to take: another press changes nothing.
    said.clear();
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("doesn't change what stands on the page: the chat goes on drawing it small", () => {
    const [page, pointed] = [said.entry("page"), said.entry("pointed")];
    said.say(page, design);
    said.say(pointed, layer("l1", "Headline"));
    expect(said.page()).toMatchObject({ kind: "node", id: "d-1", label: "Invite screen" });
    said.clear();
    said.clear();
    expect(said.get()).toBeNull();
    expect(said.page()).toMatchObject({ kind: "node", id: "d-1" });
    said.leave(page);
    expect(said.page()).toBeNull();
  });

  it("keeps the page's thing off while they stay, and brings it back on the next visit", () => {
    const page = said.entry("page");
    said.say(page, task);
    said.clear();
    // Drawn again: a new title, another version of it.
    said.say(page, { ...task, label: "Find 20 leads" });
    expect(said.get()).toBeNull();
    said.leave(page);
    said.say(said.entry("page"), task);
    expect(label()).toBe("Find leads");
  });

  it("lets something else on the same page in, and the first again after it", () => {
    const page = said.entry("page");
    said.say(page, design);
    said.clear();
    said.say(page, task);
    expect(label()).toBe("Find leads");
    said.say(page, design);
    expect(label()).toBe("Invite screen");
  });

  it("keeps a layer off until another is picked", () => {
    const [page, pointed] = [said.entry("page"), said.entry("pointed")];
    said.say(page, design);
    said.say(pointed, layer("l1", "Headline"));
    said.clear();
    said.say(pointed, layer("l1", "Headline"));
    expect(label()).toBe("Invite screen");
    said.say(pointed, layer("l2", "Button"));
    expect(label()).toBe("Button in Invite screen");
  });
});

describe("the folder a new chat works in", () => {
  it("is the one the page on top says, whatever became of the chip", () => {
    const [outer, inner] = [said.entry("page"), said.entry("page")];
    said.say(outer, task, "launch");
    expect(said.folder()).toBe("launch");
    said.say(inner, design, "marketing");
    expect(said.folder()).toBe("marketing");
    said.clear();
    expect(said.folder()).toBe("marketing");
    said.leave(inner);
    expect(said.folder()).toBe("launch");
  });

  it("is told apart from the thing: only the folder changed", () => {
    const page = said.entry("page");
    said.say(page, null, "marketing");
    said.say(page, null, "sales");
    expect(said.folder()).toBe("sales");
  });
});

describe("in the message box", () => {
  it("shows it beside a page, and nothing for a chat alone", async () => {
    said.say(said.entry("page"), task, "marketing");
    const beside = await appAt(`/w/acme/tasks/MKT-12/find-leads?chat=${chatId(1)}`);
    expect(beside.says(useAbout).about).toMatchObject({ kind: "task", id: "MKT-12" });
    expect(beside.says(useChatFolder)).toBe("marketing");
    const alone = await appAt(`/w/acme/chats/a-${chatId(1).replaceAll("-", "")}`);
    expect(alone.says(useAbout).about).toBeNull();
    expect(alone.says(useChatFolder)).toBeNull();
  });

  it("changes nothing on the page's first draw", async () => {
    // What a page says counts once it is there: two pages change places without a word of the first.
    const app = await appAt(`/w/acme/tasks?chat=${chatId(1)}`);
    app.says(() => usePageAbout(task));
    app.says(() => usePointedAt(layer("l1", "Headline")));
    expect(said.get()).toBeNull();
  });
});
