import { describe, expect, it, vi } from "vitest";
import type { InstructionVersion } from "@/features/instructions/types";
import { ApiError } from "@/lib/http/errors";
import type { Author } from "@/lib/storage/types";
import { undoChanges, type UndoDeps, type UndoMessage, type UndoOptions, type UndoQuestion } from "../undo-run";
import { GUIDE, guideChange, type Change } from "../change";
import { fileStorage, guideStorage } from "../undo-storage";
import { listed } from "../undo-words";
import { agent, alex, FakeFiles, riley, sam } from "./fake-files";

/** What nobody should have to know: how Undo works inside. */
const INSIDE = /\b(versions?|merge[ds]?|conflicts?|base|revert|diff|overlap|sync|storage|node|undefined|null)\b/i;

/** Someone at a desk: what they are asked and told, and what they answer. */
function desk(files: FakeFiles, given: Partial<UndoDeps> & { answer?: boolean | (() => boolean) } = {}) {
  const asked: UndoQuestion[] = [];
  const told: UndoMessage[] = [];
  const { answer = true, ...own } = given;
  const plain = (...texts: Array<string | null | undefined>) => texts.forEach((text) => expect(text ?? "").not.toMatch(INSIDE));
  const storage = fileStorage(files.client, files.moveTicket);
  const deps: UndoDeps = {
    storageOf: () => storage,
    me: alex.userId,
    canWrite: (node) => !files.readOnly.has(node.rootId),
    agentAt: () => null,
    isUnsaved: () => false,
    isDeleted: () => false,
    inside: (id) => files.inside(id),
    show: () => {},
    during: (_kind, _node, write) => write(),
    ask: async (question) => {
      plain(question.title, question.text, question.action, ...question.files.map((file) => file.note));
      asked.push(question);
      return typeof answer === "function" ? answer() : answer;
    },
    tell: (message) => {
      plain(message.title, message.text, message.action?.label);
      told.push(message);
    },
    seeBoth: () => {},
    wait: async () => {},
    ...own,
  };
  const last = () => told[told.length - 1]!;
  return {
    asked,
    told,
    last,
    undo: (changes: Change | Change[], options?: UndoOptions) => undoChanges([changes].flat(), deps, options),
    /** Clicks the button of the last message, and waits until that is done. */
    click: async () => {
      await last().action!.run();
    },
  };
}

const PAGE = "# Pricing\n\nOne plan.\n\nPrices are in dollars.\n\nAsk us anything.\n";
const changed = (nodeId: string, from: number | null, to: number | null, path = `/Marketing/${nodeId}.md`): Change => ({ nodeId, path, kind: "changed", from, to });
const made = (nodeId: string, to: number | null = 1, path = `/Marketing/${nodeId}.md`): Change => ({ nodeId, path, kind: "made", from: null, to });
const deleted = (nodeId: string, path = `/Marketing/${nodeId}.md`): Change => ({ nodeId, path, kind: "deleted", from: 1, to: null });

/** Pricing, which the agent has just changed. */
const pricing = (newer = true) => new FakeFiles(newer).folder("Marketing").file("pricing", PAGE).file("other", "# Other\n");
const agentEdits = (files: FakeFiles) => files.save("pricing", PAGE.replace("One plan.", "Two plans."), agent);

describe("undoing one change", () => {
  it("puts back what was there before, and offers to put the change back", async () => {
    const files = pricing();
    agentEdits(files);
    const { undo, told, asked, click, last } = desk(files);
    const result = await undo(changed("pricing", 1, 2));
    expect(files.text("pricing")).toBe(PAGE);
    expect(files.newest("pricing")).toMatchObject({ version: 3, createdBy: alex, restoredFrom: 1 });
    expect(asked).toEqual([]);
    expect(told).toEqual([{ title: "Undid it in pricing.md", action: { label: "Put it back", run: expect.any(Function) } }]);
    expect(result).toMatchObject({ undone: [changed("pricing", 1, 2)], gone: [], left: [], canceled: false });

    await click();
    expect(files.text("pricing")).toBe(PAGE.replace("One plan.", "Two plans."));
    expect(last()).toMatchObject({ title: "Put it back in pricing.md", action: { label: "Undo it again" } });
    await click();
    expect(files.text("pricing")).toBe(PAGE);
    expect(last()).toMatchObject({ title: "Undid it in pricing.md", action: { label: "Put it back" } });
    expect(files.newest("pricing").version).toBe(5);
  });

  it("takes only the change out when someone went on writing", async () => {
    const files = pricing();
    agentEdits(files);
    files.save("pricing", files.text("pricing")!.replace("Ask us anything.", "Ask Riley anything."), riley);
    const { undo, last, click } = desk(files);
    await undo(changed("pricing", 1, 2));
    expect(files.text("pricing")).toBe(PAGE.replace("Ask us anything.", "Ask Riley anything."));
    expect(last()).toMatchObject({ title: "Undid it in pricing.md", text: "What was changed after it stays.", action: { label: "Put it back" } });
    await click();
    expect(files.text("pricing")).toBe(PAGE.replace("One plan.", "Two plans.").replace("Ask us anything.", "Ask Riley anything."));
  });

  it("writes nothing when the same words were changed again, and offers to see both", async () => {
    const files = pricing();
    agentEdits(files);
    files.save("pricing", files.text("pricing")!.replace("Two plans.", "Two plans, billed yearly."), riley);
    const seen: Change[] = [];
    const { undo, last, click } = desk(files, { seeBoth: (change) => seen.push(change) });
    const result = await undo(changed("pricing", 1, 2));
    expect(files.newest("pricing").version).toBe(3);
    expect(last()).toMatchObject({
      title: "Can't undo it in pricing.md",
      text: "Someone changed the same words later, so this can't be undone by itself.",
      tone: "failed",
      action: { label: "See both" },
    });
    expect(result.left).toEqual([{ change: changed("pricing", 1, 2), why: "changed later", text: "Someone changed the same words later, so this can't be undone by itself." }]);
    expect(result.undone).toEqual([]);
    await click();
    expect(seen).toEqual([changed("pricing", 1, 2)]);
    // A page can show both in its own way.
    const mine: Change[] = [];
    await undo(changed("pricing", 1, 2), { seeBoth: (change) => mine.push(change) });
    await click();
    expect(mine).toHaveLength(1);
    expect(seen).toHaveLength(1);
  });

  it("says a change is gone when it is, and never when it isn't", async () => {
    const files = pricing();
    agentEdits(files);
    const { undo, last } = desk(files);
    await undo(changed("pricing", 1, 2));
    const result = await undo(changed("pricing", 1, 2));
    expect(files.newest("pricing").version).toBe(3);
    expect(last()).toEqual({ title: "That change is already gone.", tone: "nothing" });
    expect(result).toMatchObject({ undone: [], gone: [changed("pricing", 1, 2)], left: [] });
    // Someone writes it again: it isn't gone anymore.
    agentEdits(files);
    await undo(changed("pricing", 1, 2));
    expect(files.text("pricing")).toBe(PAGE);
    expect(last().title).toBe("Undid it in pricing.md");
  });

  it("names the status a task goes back to", async () => {
    const task = (status: string) => `---\nid: MKT-4\nstatus: ${status}\n---\n# Launch emails\n`;
    const files = new FakeFiles().folder("Marketing").folder("tasks", "Marketing").file("mkt-4", task("todo"), { parentId: "tasks", name: "MKT-4 Launch emails.md" });
    files.save("mkt-4", task("done"), agent);
    const { undo, last, click } = desk(files);
    await undo(changed("mkt-4", 1, null, "/Marketing/tasks/MKT-4 Launch emails.md"));
    expect(files.text("mkt-4")).toBe(task("todo"));
    expect(last()).toMatchObject({ title: "Undid it in MKT-4 Launch emails.md", text: "Its status is To do again." });
    await click();
    expect(last()).toMatchObject({ title: "Put it back in MKT-4 Launch emails.md", text: "Its status is Done again." });
  });

  it("uses the name the file has now", async () => {
    const files = pricing();
    agentEdits(files);
    files.move("pricing", { name: "Plans and prices.md" });
    const { undo, last } = desk(files);
    await undo(changed("pricing", 1, 2));
    expect(last().title).toBe("Undid it in Plans and prices.md");
  });

  it("calls a file that stands for something by that", async () => {
    const files = new FakeFiles().folder("Marketing").folder("Spring", "Marketing", "Spring launch").folder("artboards", "Spring");
    files.file("board", "<div>\n<p>One</p>\n</div>\n", { parentId: "artboards", name: "instagram-post-2.html", mediaType: "text/html" });
    files.save("board", "<div>\n<p>Two</p>\n</div>\n", agent);
    files.file("skill", "# Launch email\n", { parentId: "Spring", name: "SKILL.md" });
    files.save("skill", "# Launch email\n\nMore.\n", agent);
    const { undo, last } = desk(files);
    await undo(changed("board", 1, 2, "/Marketing/Spring launch/artboards/instagram-post-2.html"));
    expect(last().title).toBe("Undid it in Instagram post 2 of Spring launch");
    await undo(changed("skill", 1, 2, "/Marketing/Spring launch/SKILL.md"));
    expect(last().title).toBe("Undid it in Spring launch");
  });
});

describe("when others write at the same time", () => {
  for (const newer of [true, false]) {
    it(`looks again when someone saves in between, on ${newer ? "a newer" : "an older"} service`, async () => {
      const files = pricing(newer);
      agentEdits(files);
      let saves = 1;
      files.before = (call) => {
        if ((call === "restore" || call === "saveContent") && saves-- > 0) files.save("pricing", files.text("pricing")!.replace("Ask us anything.", "Ask Riley anything."), riley);
      };
      const { undo, last } = desk(files);
      const result = await undo(changed("pricing", 1, 2));
      expect(files.text("pricing")).toBe(PAGE.replace("Ask us anything.", "Ask Riley anything."));
      expect(last().title).toBe("Undid it in pricing.md");
      expect(result.undone).toHaveLength(1);
    });

    it(`tries three more times, then says so and leaves everything, on ${newer ? "a newer" : "an older"} service`, async () => {
      const files = pricing(newer);
      agentEdits(files);
      let saves = 0;
      files.before = (call) => {
        // Riley's next line, every time.
        if (call === "restore" || call === "saveContent") files.save("pricing", `${files.text("pricing")}\nLine ${++saves}.\n`, riley);
      };
      const { undo, last } = desk(files);
      const result = await undo(changed("pricing", 1, 2));
      expect(result.left).toMatchObject([{ why: "keeps changing" }]);
      expect(last()).toMatchObject({ title: "Can't undo it in pricing.md", text: "It keeps changing right now. Try again in a moment.", tone: "failed" });
      expect(saves).toBe(4);
      expect(files.text("pricing")).toContain("Two plans.");
      for (let line = 1; line <= saves; line += 1) expect(files.text("pricing")).toContain(`Line ${line}.`);
    });

    it(`two tabs undo the same thing at once: it is done once, on ${newer ? "a newer" : "an older"} service`, async () => {
      const files = pricing(newer);
      agentEdits(files);
      const [here, there] = [desk(files), desk(files)];
      const results = await Promise.all([here.undo(changed("pricing", 1, 2)), there.undo(changed("pricing", 1, 2))]);
      expect(files.text("pricing")).toBe(PAGE);
      const titles = [here.last().title, there.last().title].sort();
      expect(titles).toEqual(["That change is already gone.", "Undid it in pricing.md"]);
      expect(results.map((result) => result.undone.length + result.gone.length)).toEqual([1, 1]);
      expect(results.flatMap((result) => result.left)).toEqual([]);
    });
  }

  it("does a change once when its button is clicked twice", async () => {
    const files = pricing();
    agentEdits(files);
    const { undo, told } = desk(files);
    const [first, second] = await Promise.all([undo(changed("pricing", 1, 2)), undo(changed("pricing", 1, 2))]);
    expect(first).toBe(second);
    expect(told).toHaveLength(1);
    expect(files.newest("pricing").version).toBe(3);
  });

  it("tells both places that show a change, when both were clicked", async () => {
    const files = pricing();
    agentEdits(files);
    const { undo } = desk(files);
    const heard: string[] = [];
    await Promise.all(["the chat", "the page"].map((place) => undo(changed("pricing", 1, 2), { onSettled: (isUndone) => heard.push(`${place} ${isUndone}`) })));
    expect(heard.sort()).toEqual(["the chat true", "the page true"]);
  });

  it("undoes it once when two tabs do it at the same time, whatever stands in the file", async () => {
    for (const later of [null, "Ask Riley anything."]) {
      for (const wait of ["getNode", "listVersions", "getContent"] as const) {
        const files = pricing();
        agentEdits(files);
        if (later) files.save("pricing", files.text("pricing")!.replace("Ask us anything.", later), riley);
        const [here, there] = [desk(files), desk(files)];
        // The other tab is done while this one is still reading.
        let other: Promise<unknown> | null = null;
        files.before = (call) => {
          if (call === wait && !other) other = there.undo(changed("pricing", 1, 2));
        };
        const result = await here.undo(changed("pricing", 1, 2));
        await other;
        expect(files.text("pricing"), wait).toBe(later ? PAGE.replace("Ask us anything.", later) : PAGE);
        expect(files.newest("pricing").version, wait).toBe(later ? 4 : 3);
        expect(result.left, wait).toEqual([]);
        // Put back in one tab, undone again in the other: still nobody's words are lost.
        const [first, second] = here.last().action ? [here, there] : [there, here];
        await first.click();
        expect(files.text("pricing")).toContain("Two plans.");
        await second.undo(changed("pricing", 1, 2));
        expect(files.text("pricing"), wait).toBe(later ? PAGE.replace("Ask us anything.", later) : PAGE);
      }
    }
  });

  it("waits while an agent works on the file, unless the caller knows better", async () => {
    const files = pricing();
    agentEdits(files);
    const { undo, last } = desk(files, { agentAt: () => "Otterflo" });
    const result = await undo(changed("pricing", 1, 2));
    expect(result.left).toMatchObject([{ why: "agent at work" }]);
    expect(last()).toMatchObject({ title: "Can't undo it in pricing.md", text: "Otterflo is still working on it. Try again when it's done." });
    expect(files.newest("pricing").version).toBe(2);
    await undo(changed("pricing", 1, 2), { whileWorking: true });
    expect(files.text("pricing")).toBe(PAGE);
  });

  it("lets words typed here be saved first, and never goes over them", async () => {
    const files = pricing();
    agentEdits(files);
    let waits = 0;
    const save = () => {
      waits += 1;
      if (waits === 2) files.save("pricing", files.text("pricing")!.replace("Ask us anything.", "Ask Alex anything."), alex);
      return Promise.resolve();
    };
    const typing = desk(files, { isUnsaved: () => waits < 2, wait: save });
    await typing.undo(changed("pricing", 1, 2));
    expect(files.text("pricing")).toBe(PAGE.replace("Ask us anything.", "Ask Alex anything."));

    const stuck = desk(files, { isUnsaved: () => true });
    const before = files.newest("pricing").version;
    await stuck.undo(changed("pricing", before - 1, before));
    expect(stuck.last()).toMatchObject({ title: "Can't undo it in pricing.md", text: "What you typed in it isn't saved yet. Try again in a moment.", tone: "failed" });
    expect(files.newest("pricing").version).toBe(before);
  });
});

describe("a file the change made", () => {
  const article = (newer = true) => new FakeFiles(newer).folder("Marketing").file("exports-article", "# Exports\n", { by: agent });

  it("asks before it deletes it, and can bring it back", async () => {
    const files = article();
    const no = desk(files, { answer: false });
    const canceled = await no.undo(made("exports-article"));
    expect(no.asked).toEqual([{ title: "Delete exports-article.md?", text: "You can bring it back.", files: [], action: "Delete", deletes: true }]);
    expect(canceled).toMatchObject({ canceled: true, undone: [], left: [] });
    expect(no.told).toEqual([]);
    expect(files.text("exports-article")).toBe("# Exports\n");

    const { undo, last, click } = desk(files);
    await undo(made("exports-article"));
    expect(files.text("exports-article")).toBeNull();
    expect(last()).toMatchObject({ title: "Deleted exports-article.md", action: { label: "Put it back" } });
    await click();
    expect(files.text("exports-article")).toBe("# Exports\n");
    expect(last()).toMatchObject({ title: "exports-article.md is back", action: { label: "Delete it again" } });
    await click();
    expect(files.text("exports-article")).toBeNull();
  });

  it("says when it can't be brought back, and offers nothing then", async () => {
    const files = article(false);
    const { undo, asked, last } = desk(files);
    await undo(made("exports-article"));
    expect(asked[0]!.text).toBe("It can't be brought back.");
    expect(last()).toEqual({ title: "Deleted exports-article.md" });
  });

  it("names everyone who changed it since, in the same question", async () => {
    const files = article();
    files.save("exports-article", "# Exports\n\nMore.\n", agent);
    files.save("exports-article", "# Exports\n\nMore of it.\n", riley);
    const one = desk(files, { answer: false });
    await one.undo(made("exports-article"));
    expect(one.asked[0]!.text).toBe("Riley Moore changed it since. You can bring it back.");
    files.save("exports-article", "# Exports\n\nMore of it!\n", alex);
    const two = desk(files, { answer: false });
    await two.undo(made("exports-article"));
    expect(two.asked[0]!.text).toBe("You and Riley Moore changed it since. You can bring it back.");
    files.save("exports-article", "# Exports\n\nAll of it.\n", sam);
    const three = desk(files, { answer: false });
    await three.undo(made("exports-article"));
    expect(three.asked[0]!.text).toBe("You, Sam Taylor and Riley Moore changed it since. You can bring it back.");
  });

  it("keeps it when someone writes in it while the question is open", async () => {
    const files = article();
    const { undo, last } = desk(files, {
      answer: () => {
        files.save("exports-article", "# Exports\n\nMine.\n", riley);
        return true;
      },
    });
    const result = await undo(made("exports-article"));
    expect(files.text("exports-article")).toBe("# Exports\n\nMine.\n");
    expect(last()).toMatchObject({ title: "Can't delete exports-article.md", text: "Riley Moore changed it just now, so it stays.", tone: "failed" });
    expect(result.left).toMatchObject([{ why: "changed by others" }]);
  });

  it("asks nothing when the caller did, and then keeps what others changed", async () => {
    const files = article().file("faq", "# FAQ\n", { by: agent });
    files.save("faq", "# FAQ\n\nMine.\n", riley);
    const { undo, asked, last } = desk(files);
    await undo(made("exports-article"), { ask: false });
    expect(asked).toEqual([]);
    expect(files.text("exports-article")).toBeNull();
    await undo(made("faq"), { ask: false });
    expect(files.text("faq")).toBe("# FAQ\n\nMine.\n");
    expect(last()).toMatchObject({ title: "Can't delete faq.md", text: "Riley Moore changed it since, so it stays." });
  });

  it("leaves a folder it made when something is in it", async () => {
    const files = new FakeFiles().folder("Marketing").folder("launch", "Marketing", "Launch").file("plan", "# Plan\n", { parentId: "launch", by: riley });
    const { undo, asked, last } = desk(files);
    await undo(made("launch", null, "/Marketing/Launch"));
    expect(asked).toEqual([]);
    expect(last()).toMatchObject({ title: "Can't delete Launch", text: "Other things are in it.", tone: "failed" });
    files.remove("plan");
    await undo(made("launch", null, "/Marketing/Launch"));
    expect(asked[0]!.title).toBe("Delete Launch?");
    expect(files.calls).toContain("deleteNode launch");
  });

  it("leaves an empty folder where a folder can't be brought back", async () => {
    const files = new FakeFiles(false).folder("Marketing").folder("launch", "Marketing", "Launch");
    const { undo, last } = desk(files);
    await undo(made("launch", null, "/Marketing/Launch"));
    expect(files.calls.filter((call) => call.startsWith("deleteNode"))).toEqual([]);
    expect(last()).toMatchObject({ title: "Can't delete Launch", text: "It couldn't be brought back." });
  });
});

describe("a file the change deleted", () => {
  it("brings it back, and says its new name when the old one is taken", async () => {
    const files = pricing();
    files.remove("pricing");
    const { undo, last, asked, click } = desk(files);
    await undo(deleted("pricing"));
    expect(asked).toEqual([]);
    expect(files.text("pricing")).toBe(PAGE);
    expect(last()).toMatchObject({ title: "pricing.md is back", action: { label: "Delete it again" } });
    await click();
    expect(last()).toMatchObject({ title: "Deleted pricing.md", action: { label: "Put it back" } });

    files.file("new", "# New prices\n", { name: "pricing.md", by: riley });
    await undo(deleted("pricing"));
    expect(last()).toMatchObject({ title: "pricing.md is back", text: "Its name is pricing 2.md now, because that one was taken." });
    expect(files.text("new")).toBe("# New prices\n");
  });

  it("doesn't delete it again after someone wrote in it", async () => {
    const files = pricing();
    files.remove("pricing");
    const { undo, last, click } = desk(files);
    await undo(deleted("pricing"));
    files.save("pricing", `${PAGE}\nMine.\n`, riley);
    await click();
    expect(files.text("pricing")).toBe(`${PAGE}\nMine.\n`);
    expect(last()).toMatchObject({ title: "Can't delete pricing.md", text: "Riley Moore changed it since, so it stays." });
  });

  it("says why it can't", async () => {
    const files = new FakeFiles().folder("Marketing").folder("launch", "Marketing", "Launch").file("plan", "# Plan\n", { parentId: "launch" });
    files.remove("plan");
    files.remove("launch");
    const { undo, last } = desk(files);
    const plan = deleted("plan", "/Marketing/Launch/plan.md");
    await undo(plan);
    expect(last()).toMatchObject({ title: "Can't bring plan.md back", text: "The folder it was in was deleted too. Bring that folder back first.", tone: "failed" });
    files.readOnly.add("Marketing");
    await undo(plan);
    // The service doesn't say why, so nobody is told a reason.
    expect(last()).toMatchObject({ title: "Can't bring plan.md back", text: "Someone else may be able to, like whoever deleted it." });

    const older = pricing(false);
    older.remove("pricing");
    const there = desk(older);
    await there.undo(deleted("pricing"));
    expect(there.last()).toMatchObject({ title: "Can't bring pricing.md back", text: "Deleted files can't be brought back here yet." });

    // It is there: someone was faster.
    const back = pricing();
    const done = desk(back);
    await done.undo(deleted("pricing"));
    expect(done.last()).toEqual({ title: "That change is already gone.", tone: "nothing" });
  });

  it("says when a folder is too big to come back", async () => {
    const files = new FakeFiles().folder("Marketing").folder("photos", "Marketing", "Photos");
    files.remove("photos");
    files.before = (call, id) => {
      if (call === "undelete" && id === "photos") throw new ApiError("storage", 409, "too_large", "That folder held more than 2,000 files, too many to bring back at once.");
    };
    const { undo, last } = desk(files);
    await undo(deleted("photos", "/Marketing/Photos"));
    expect(last()).toMatchObject({ title: "Can't bring Photos back", text: "It held more than 2,000 files, too many to bring back at once." });
  });

  it("offers nothing for a folder that is back: people may be putting things in it", async () => {
    const files = new FakeFiles().folder("Marketing").folder("launch", "Marketing", "Launch").file("plan", "# Plan\n", { parentId: "launch" });
    files.remove("launch");
    const { undo, last } = desk(files);
    await undo(deleted("launch", "/Marketing/Launch"));
    expect(files.text("plan")).toBe("# Plan\n");
    expect(last()).toEqual({ title: "Launch is back" });
  });
});

describe("a file that was moved or renamed", () => {
  const renamed: Change = { nodeId: "pricing", path: "/Marketing/prices.md", kind: "moved", from: null, to: null, before: { parentId: "Marketing", name: "pricing.md" }, after: { parentId: "Marketing", name: "prices.md" } };

  it("gives it its name back, and offers the other way", async () => {
    const files = pricing();
    files.move("pricing", { name: "prices.md" });
    const { undo, last, click } = desk(files);
    await undo(renamed);
    expect(files.path("pricing")).toBe("/Marketing/pricing.md");
    expect(last()).toMatchObject({ title: "It's called pricing.md again", action: { label: "Put it back" } });
    await click();
    expect(files.path("pricing")).toBe("/Marketing/prices.md");
    expect(last()).toMatchObject({ title: "It's called prices.md again", action: { label: "Undo it again" } });
  });

  it("takes it back to its folder, also in another team's", async () => {
    const files = pricing().folder("Sales").folder("archive", "Marketing", "Archive");
    files.move("pricing", { parentId: "archive" });
    const { undo, last } = desk(files);
    await undo({ ...renamed, path: "/Marketing/Archive/pricing.md", after: { parentId: "archive", name: "pricing.md" } });
    expect(files.path("pricing")).toBe("/Marketing/pricing.md");
    expect(last().title).toBe("pricing.md is back in Marketing");
    expect(files.calls.filter((call) => call.startsWith("moveTicket"))).toEqual([]);
    files.move("pricing", { parentId: "Sales" });
    await undo({ ...renamed, path: "/Sales/pricing.md", after: { parentId: "Sales", name: "pricing.md" } });
    expect(files.path("pricing")).toBe("/Marketing/pricing.md");
    expect(files.calls).toContain("moveTicket pricing Marketing");
  });

  it("says when the name is taken, the folder is gone, or someone moved it again", async () => {
    const files = pricing().folder("old", "Marketing", "Old");
    files.move("pricing", { name: "prices.md" });
    files.file("new", "# New\n", { name: "pricing.md", by: riley });
    const { undo, last } = desk(files);
    await undo(renamed);
    expect(last()).toMatchObject({ title: "Can't rename prices.md back", text: "Something else is called pricing.md there now.", tone: "failed" });
    files.remove("old");
    await undo({ ...renamed, before: { parentId: "old", name: "prices.md" } });
    expect(last()).toMatchObject({ title: "Can't move prices.md back", text: "The folder it was in isn't there anymore." });
    files.move("pricing", { name: "Our prices.md" });
    const result = await undo(renamed);
    expect(last()).toMatchObject({ title: "Can't rename Our prices.md back", text: "Someone renamed or moved it later." });
    expect(last().action).toBeUndefined();
    expect(result.left).toMatchObject([{ why: "moved later" }]);
    expect(files.path("pricing")).toBe("/Marketing/Our prices.md");
  });

  it("never goes over a name someone gave it in this moment", async () => {
    const files = pricing();
    files.move("pricing", { name: "prices.md" });
    let reads = 0;
    files.before = (call) => {
      if (call === "getNode" && ++reads === 2) files.move("pricing", { name: "Our prices.md" });
    };
    const { undo, last } = desk(files);
    await undo(renamed);
    expect(files.path("pricing")).toBe("/Marketing/Our prices.md");
    expect(last().text).toBe("Someone renamed or moved it later.");
  });
});

describe("a file that can't be reached or changed", () => {
  it("says so when it isn't there, and that it is gone only when that is known", async () => {
    const files = pricing();
    agentEdits(files);
    files.hidden.add("Marketing");
    const { undo, last } = desk(files);
    await undo(changed("pricing", 1, 2));
    expect(last()).toMatchObject({ title: "Can't undo it in pricing.md", text: "It isn't there anymore. It was deleted, or moved where you can't open it.", tone: "failed" });
    await undo(made("pricing"));
    expect(last()).toMatchObject({ title: "Can't delete pricing.md", text: "It isn't there anymore. It was deleted, or moved where you can't open it." });
    const knowing = desk(files, { isDeleted: () => true });
    await knowing.undo(made("pricing"));
    expect(knowing.last()).toEqual({ title: "That change is already gone.", tone: "nothing" });
    await knowing.undo(changed("pricing", 1, 2));
    expect(knowing.last()).toMatchObject({ title: "Can't undo it in pricing.md", text: "It was deleted later. Bring it back first." });
  });

  it("changes nothing in a file that someone moved into their Private since, and doesn't call it deleted", async () => {
    const files = pricing().folder("Private");
    files.save("pricing", PAGE.replace("One plan.", "Two plans."), agent);
    const { undo, last, click } = desk(files);
    await undo(changed("pricing", 1, 2));
    files.move("pricing", { parentId: "Private" });
    files.hidden.add("Private");
    const version = files.newest("pricing").version;
    // The message with its button was still there.
    await click();
    expect(last()).toMatchObject({ title: "Can't put it back in pricing.md", text: "It isn't there anymore. It was deleted, or moved where you can't open it.", tone: "failed" });
    await undo({ ...changed("pricing", null, null), kind: "moved", before: { parentId: "Marketing", name: "pricing.md" } });
    expect(last().text).toBe("It isn't there anymore. It was deleted, or moved where you can't open it.");
    expect(files.newest("pricing").version).toBe(version);
    expect(files.path("pricing")).toBe("/Private/pricing.md");
  });

  it("says so when it goes while it is being read", async () => {
    for (const moment of ["listVersions", "getContent"] as const) {
      const files = pricing();
      agentEdits(files);
      files.save("pricing", files.text("pricing")!.replace("Ask us anything.", "Ask Riley anything."), riley);
      files.before = (call) => {
        if (call === moment && files.text("pricing") !== null) files.remove("pricing");
      };
      const { undo, last } = desk(files);
      const result = await undo(changed("pricing", 1, 2));
      expect(last()).toMatchObject({ title: "Can't undo it in pricing.md", text: "It isn't there anymore. It was deleted, or moved where you can't open it." });
      expect(result.left).toMatchObject([{ why: "not there" }]);
    }
  });

  it("says so when it may only be read, known here or not", async () => {
    const files = pricing();
    agentEdits(files);
    files.readOnly.add("Marketing");
    for (const canWrite of [() => false, () => true]) {
      const { undo, last } = desk(files, { canWrite });
      const result = await undo(changed("pricing", 1, 2));
      expect(last()).toMatchObject({ title: "Can't undo it in pricing.md", text: "You can read it, not change it.", tone: "failed" });
      expect(result.left).toMatchObject([{ why: "read only" }]);
    }
    expect(files.newest("pricing").version).toBe(2);
  });

  it("says so when what was there before can't be read", async () => {
    const files = pricing();
    agentEdits(files);
    files.save("pricing", files.text("pricing")!.replace("Ask us anything.", "Ask Riley anything."), riley);
    files.before = (call) => {
      if (call === "getContent") throw new ApiError("storage", 404, "not_found", "Version not found");
    };
    const { undo, last } = desk(files);
    await undo(changed("pricing", 1, 2));
    expect(last()).toMatchObject({ title: "Can't undo it in pricing.md", text: "What it said before can't be read anymore.", tone: "failed" });
    // Nobody changed it since: it goes back as a whole, unread.
    files.save("pricing", files.text("pricing")!, agent);
    await undo(changed("pricing", 3, 4));
    expect(last()).toEqual({ title: "That change is already gone.", tone: "nothing" });
  });

  it("puts a picture back only as a whole", async () => {
    const picture = (value: number) => new Uint8Array([137, 80, 78, 71, 255, 254, value]);
    const files = new FakeFiles().folder("Marketing").file("hero", picture(1), { name: "hero.png", mediaType: "image/png" });
    files.save("hero", picture(2), agent);
    const { undo, last } = desk(files);
    const change = changed("hero", 1, 2, "/Marketing/hero.png");
    await undo(change);
    expect(files.newest("hero")).toMatchObject({ version: 3, restoredFrom: 1 });
    files.save("hero", picture(3), riley);
    await undo(change);
    expect(last()).toMatchObject({ title: "Can't undo it in hero.png", text: "Someone saved it again later, and a file like this only goes back as a whole.", action: { label: "See both" } });
    // A text that isn't one after all is treated the same.
    files.file("notes", new Uint8Array([72, 105, 255, 10]), { mediaType: "text/markdown" });
    files.save("notes", new Uint8Array([72, 111, 255, 10]), agent);
    files.save("notes", new Uint8Array([72, 111, 255, 10, 65, 10]), riley);
    await undo(changed("notes", 1, 2));
    expect(last().text).toBe("Someone saved it again later, and a file like this only goes back as a whole.");
    expect(files.newest("notes").version).toBe(3);
  });

  it("passes on what the service says when it is something else", async () => {
    const files = pricing();
    agentEdits(files);
    files.before = (call) => {
      if (call === "restore") throw new ApiError("storage", 402, "storage_full", "Your workspace is out of space. Delete something, or get more.");
    };
    const { undo, last } = desk(files);
    const result = await undo(changed("pricing", 1, 2));
    expect(last()).toMatchObject({ title: "Can't undo it in pricing.md", text: "Your workspace is out of space. Delete something, or get more.", tone: "failed" });
    expect(result.left).toMatchObject([{ why: "refused" }]);
  });
});

describe("when the network goes", () => {
  it("says that nothing changed when nothing was sent", async () => {
    const files = pricing();
    agentEdits(files);
    files.network = () => "lost";
    const { undo, last } = desk(files);
    const result = await undo(changed("pricing", 1, 2));
    expect(last()).toMatchObject({ title: "Can't undo it in pricing.md", text: "Can't reach Otterflo right now. Nothing was changed.", tone: "failed" });
    expect(result.left).toMatchObject([{ why: "offline" }]);
    expect(files.newest("pricing").version).toBe(2);
  });

  it("finds out whether a write arrived when its answer didn't", async () => {
    const files = pricing();
    agentEdits(files);
    let lose = 1;
    files.network = (call) => (call === "restore" && lose-- > 0 ? "unanswered" : undefined);
    const { undo, last, click } = desk(files);
    const result = await undo(changed("pricing", 1, 2));
    expect(files.newest("pricing").version).toBe(3);
    expect(last()).toMatchObject({ title: "Undid it in pricing.md", action: { label: "Put it back" } });
    expect(result.undone).toHaveLength(1);
    await click();
    expect(files.text("pricing")).toContain("Two plans.");

    // The same for a file that is deleted, brought back and renamed.
    for (const lost of ["deleteNode", "undelete", "updateNode"] as const) {
      const other = new FakeFiles().folder("Marketing").file("faq", "# FAQ\n", { by: agent });
      let once = 1;
      other.network = (call, id) => (call === lost && id === "faq" && once-- > 0 ? "unanswered" : undefined);
      const there = desk(other);
      if (lost === "deleteNode") await there.undo(made("faq"));
      if (lost === "undelete") {
        other.remove("faq");
        await there.undo(deleted("faq"));
      }
      if (lost === "updateNode") {
        other.move("faq", { name: "Questions.md" });
        await there.undo({ nodeId: "faq", path: "/Marketing/Questions.md", kind: "moved", from: null, to: null, before: { parentId: "Marketing", name: "faq.md" }, after: { parentId: "Marketing", name: "Questions.md" } });
      }
      expect(there.last()).toMatchObject({ title: { deleteNode: "Deleted faq.md", undelete: "faq.md is back", updateNode: "It's called faq.md again" }[lost], action: { run: expect.any(Function) } });
    }
  });

  it("knows that its write arrived, whatever someone wrote right after it", async () => {
    for (const newer of [true, false]) {
      for (const isLater of [false, true]) {
        const files = pricing(newer);
        agentEdits(files);
        // With something later to keep, what it writes is a text of its own.
        if (isLater) files.save("pricing", files.text("pricing")!.replace("Ask us anything.", "Ask Riley anything."), riley);
        const at = files.newest("pricing").version + 1;
        files.network = (call) => (/restore|saveContent/.test(call) && files.newest("pricing").version < at ? "unanswered" : undefined);
        files.before = () => {
          // Riley changes the very words that just came back.
          if (files.newest("pricing").version === at) files.save("pricing", files.text("pricing")!.replace("One plan.", "One simple plan."), riley);
        };
        const { undo, last, click } = desk(files);
        const result = await undo(changed("pricing", 1, 2));
        expect(files.newest("pricing")).toMatchObject({ version: at + 1, createdBy: riley });
        expect(last()).toMatchObject({ title: "Undid it in pricing.md", action: { label: "Put it back" } });
        expect(result.back).toEqual([changed("pricing", at - 1, at)]);
        await click();
        expect(last()).toMatchObject({ title: "Can't put it back in pricing.md", text: "Someone changed the same words later, so this can't be undone by itself." });
        expect(files.text("pricing")).toContain("One simple plan.");
      }
    }
  });

  it("says that it doesn't know when it can't find out", async () => {
    const files = pricing();
    agentEdits(files);
    let gone = false;
    files.network = (call) => {
      if (gone) return "lost";
      gone = call === "restore";
      return gone ? "unanswered" : undefined;
    };
    const { undo, last } = desk(files);
    const result = await undo(changed("pricing", 1, 2));
    expect(last()).toMatchObject({ title: "Not sure it was undone in pricing.md", text: "The connection went away in the middle. Look at it again in a moment.", tone: "failed" });
    expect(result.left).toMatchObject([{ why: "lost" }]);
  });
});

describe("undoing several files", () => {
  /** Seven pages the agent changed in one run. */
  const seven = () => {
    const files = new FakeFiles().folder("Marketing");
    const names = ["pricing", "plan", "faq", "about", "team", "press", "terms"];
    for (const name of names) {
      files.file(name, `# ${name}\n\nOne.\n`);
      files.save(name, `# ${name}\n\nTwo.\n`, agent);
    }
    return { files, names, changes: names.map((name) => changed(name, 1, 2)) };
  };

  it("asks once with the list, does them one by one, and says what stayed", async () => {
    const { files, names, changes } = seven();
    files.save("pricing", "# pricing\n\nTwo and a half.\n", riley);
    const { undo, asked, told, last, click } = desk(files);
    const result = await undo(changes);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ title: "Undo this in 7 files?", text: null, action: "Undo", deletes: false });
    expect(asked[0]!.files.map(({ name, note, stays }) => [name, note, stays])).toEqual([
      ["pricing.md", "Stays: changed later", true],
      ...names.slice(1).map((name) => [`${name}.md`, null, false]),
    ]);
    expect(told).toHaveLength(1);
    expect(last()).toMatchObject({ title: "Undid it in 6 of 7 files", text: "pricing.md changed later.", action: { label: "Put it back" } });
    expect(result.undone).toHaveLength(6);
    expect(result.left).toMatchObject([{ change: changes[0], why: "changed later" }]);
    for (const name of names.slice(1)) expect(files.text(name)).toContain("One.");
    expect(files.text("pricing")).toContain("Two and a half.");
    await click();
    expect(last()).toMatchObject({ title: "Put it back in 6 files", action: { label: "Undo it again" } });
    for (const name of names.slice(1)) expect(files.text(name)).toContain("Two.");
    expect(asked).toHaveLength(1);
  });

  it("writes nothing when the answer is no", async () => {
    const { files, changes } = seven();
    const { undo, told } = desk(files, { answer: false });
    expect(await undo(changes)).toMatchObject({ canceled: true, undone: [], left: [] });
    expect(told).toEqual([]);
    expect(files.calls.filter((call) => /^(restore|saveContent|deleteNode)/.test(call))).toEqual([]);
  });

  it("asks nothing when nothing can be undone, and says why", async () => {
    const { files, changes } = seven();
    for (const { nodeId } of changes) files.save(nodeId, `# ${nodeId}\n\nThree.\n`, riley);
    const { undo, asked, last } = desk(files);
    await undo(changes);
    expect(asked).toEqual([]);
    expect(last()).toMatchObject({ title: "Can't undo this", text: "pricing.md, plan.md and 5 more changed later.", tone: "failed" });
    expect(last().action).toBeUndefined();
    expect(listed(Array.from({ length: 1202 }, (_, index) => `${index}.md`)), "with the comma every count has").toBe("0.md, 1.md and 1,200 more");
  });

  it("says that all of it is gone when it is", async () => {
    const { files, changes } = seven();
    const { undo, asked, last } = desk(files);
    await undo(changes);
    await undo(changes);
    expect(asked).toHaveLength(1);
    expect(last()).toEqual({ title: "That change is already gone.", tone: "nothing" });
  });

  it("names them right when one name has an \"and\" in it", async () => {
    const files = new FakeFiles().folder("Legal").folder("Marketing").file("terms", "One.\n", { parentId: "Legal", name: "Terms and conditions.md" }).file("plan", "One.\n");
    for (const name of ["terms", "plan"]) files.save(name, "Two.\n", agent);
    files.readOnly.add("Legal");
    const { undo, last } = desk(files);
    await undo([changed("terms", 1, 2, "/Legal/Terms and conditions.md"), changed("plan", 1, 2)]);
    expect(last()).toMatchObject({ title: "Undid it in 1 of 2 files", text: "You can read Terms and conditions.md, not change it." });
  });

  it("stops when the network goes in the middle, and says where", async () => {
    const { files, changes } = seven();
    const six = changes.slice(0, 6);
    let writes = 0;
    files.network = (call) => {
      if (call === "restore") writes += 1;
      return writes >= 3 ? "lost" : undefined;
    };
    const { undo, last, click } = desk(files);
    const result = await undo(six);
    expect(result.undone.map((change) => change.nodeId)).toEqual(["pricing", "plan"]);
    expect(result.left.map(({ change, why }) => [change.nodeId, why])).toEqual([["faq", "lost"], ["about", "offline"], ["team", "offline"], ["press", "offline"]]);
    expect(last()).toMatchObject({
      title: "Undid it in 2 of 6 files",
      text: "Then the connection went away. Look at faq.md again in a moment. about.md, team.md and press.md weren't touched.",
      action: { label: "Put it back" },
    });
    files.network = null;
    // Back online: the rest can go on, and what is done already doesn't stand in the way.
    await undo(six);
    for (const { nodeId } of six) expect(files.text(nodeId)).toContain("One.");
    expect(last()).toMatchObject({ title: "Undid it in 4 of 6 files", text: "pricing.md and plan.md were undone already." });
    await click();
    expect(files.text("faq")).toContain("Two.");
    expect(files.text("plan")).toContain("One.");
  });

  it("says in the list what gets deleted, comes back, or gets its status back", async () => {
    const task = (status: string) => `---\nid: MKT-4\nstatus: ${status}\n---\n# Emails\n`;
    const files = new FakeFiles().folder("Marketing").folder("tasks", "Marketing").folder("old", "Marketing", "Old");
    files.file("mkt-4", task("todo"), { parentId: "tasks", name: "MKT-4 Emails.md" }).file("new", "# New\n", { by: agent }).file("gone", "# Gone\n").file("moved", "# Moved\n").file("named", "# Named\n").file("done", "# Done\n").file("last", "# Last\n", { by: agent });
    files.save("mkt-4", task("done"), agent);
    files.save("new", "# New\n\nMine too.\n", riley);
    files.remove("gone");
    files.move("moved", { parentId: "old" });
    files.move("named", { name: "Name.md" });
    files.save("done", "# Done!\n", agent);
    files.save("done", "# Done\n", riley);
    const changes: Change[] = [
      changed("mkt-4", 1, 2, "/Marketing/tasks/MKT-4 Emails.md"),
      made("new"),
      deleted("gone"),
      { nodeId: "moved", path: "/Marketing/Old/moved.md", kind: "moved", from: null, to: null, before: { parentId: "Marketing", name: "moved.md" }, after: { parentId: "old", name: "moved.md" } },
      { nodeId: "named", path: "/Marketing/Name.md", kind: "moved", from: null, to: null, before: { parentId: "Marketing", name: "named.md" }, after: { parentId: "Marketing", name: "Name.md" } },
      changed("done", 1, 2),
      made("last"),
    ];
    const { undo, asked, last, click } = desk(files);
    await undo(changes);
    expect(asked[0]).toMatchObject({ title: "Undo this in 7 files?", text: "2 of them were made here, so they get deleted. You can bring them back.", action: "Undo", deletes: true });
    expect(asked[0]!.files.map(({ name, note }) => [name, note])).toEqual([
      ["gone.md", "Comes back"],
      ["MKT-4 Emails.md", "Status goes back to To do"],
      ["moved.md", "Moves back"],
      ["Name.md", "Gets its name back"],
      ["done.md", "Undone already"],
      ["new.md", "Gets deleted. Riley Moore changed it since"],
      ["last.md", "Gets deleted"],
    ]);
    expect(last()).toMatchObject({ title: "Undid it in 6 of 7 files", text: "done.md was undone already." });
    expect(files.text("new")).toBeNull();
    expect(files.text("gone")).toBe("# Gone\n");
    await click();
    expect(last()).toMatchObject({ title: "Put it back in 6 files" });
    expect(files.text("new")).toBe("# New\n\nMine too.\n");
    expect(files.text("gone")).toBeNull();
    expect(files.path("moved")).toBe("/Marketing/Old/moved.md");
    expect(files.path("named")).toBe("/Marketing/Name.md");
    expect(files.text("mkt-4")).toBe(task("done"));
  });

  /** Launch, which the agent made with two pages in it. */
  const launch = (newer = true) => {
    const files = new FakeFiles(newer).folder("Marketing").folder("launch", "Marketing", "Launch");
    files.file("plan", "# Plan\n", { parentId: "launch", by: agent }).file("brief", "# Brief\n", { parentId: "launch", by: agent });
    return files;
  };
  const launchRun = [made("launch", null, "/Marketing/Launch"), made("plan", 1, "/Marketing/Launch/plan.md"), made("brief", 1, "/Marketing/Launch/brief.md")];
  const deletesOf = (files: FakeFiles) => files.calls.filter((call) => call.startsWith("deleteNode"));

  it("takes a folder it made in one piece with what it put in it, and brings all of it back", async () => {
    const files = launch();
    const { undo, asked, last, click } = desk(files);
    const result = await undo(launchRun);
    expect(result.undone.map(({ nodeId }) => nodeId)).toEqual(["launch", "plan", "brief"]);
    expect(asked).toEqual([{ title: "Delete Launch?", text: "The 2 files in it go with it. You can bring it back.", files: [], action: "Delete", deletes: true }]);
    expect(deletesOf(files)).toEqual(["deleteNode launch"]);
    expect(last()).toMatchObject({ title: "Deleted Launch", action: { label: "Put it back" } });
    await click();
    expect(files.path("brief")).toBe("/Marketing/Launch/brief.md");
    expect(files.text("plan")).toBe("# Plan\n");
    expect(last()).toMatchObject({ title: "Launch is back", action: { label: "Delete it again" } });
    await click();
    expect(files.text("plan")).toBeNull();
    expect(deletesOf(files)).toEqual(["deleteNode launch", "deleteNode launch"]);
    await click();
    // Not again once someone wrote in it, or put something there.
    files.save("plan", "# Plan\n\nMine.\n", riley);
    await click();
    expect(last()).toMatchObject({ title: "Can't delete Launch", text: "Riley Moore changed it since, so it stays.", tone: "failed" });
    expect(files.text("plan")).toBe("# Plan\n\nMine.\n");
    expect(files.text("brief")).toBe("# Brief\n");
  });

  it("names who changed something in the folder, and keeps all of it when that happens while the question is open", async () => {
    const files = launch();
    files.save("plan", "# Plan\n\nMine.\n", riley);
    const no = desk(files, { answer: false });
    await no.undo(launchRun);
    expect(no.asked[0]!.text).toBe("Riley Moore changed it since. The 2 files in it go with it. You can bring it back.");

    const slow = desk(files, {
      answer: () => {
        files.save("brief", "# Brief\n\nSam's.\n", sam);
        return true;
      },
    });
    await slow.undo(launchRun);
    expect(deletesOf(files)).toEqual([]);
    expect(slow.last()).toMatchObject({ title: "Can't delete Launch", text: "Sam Taylor changed it just now, so it stays." });

    const slower = desk(files, {
      answer: () => {
        files.file("notes", "# Notes\n", { parentId: "launch", by: riley });
        return true;
      },
    });
    await slower.undo(launchRun);
    expect(deletesOf(files)).toEqual([]);
    expect(slower.last()).toMatchObject({ title: "Can't delete Launch", text: "Other things are in it." });
    // What it made goes anyway, one by one, when it can't take the folder along.
    const last = desk(files);
    await last.undo(launchRun);
    expect(last.asked[0]!.files.map(({ name, note }) => [name, note])).toEqual([
      ["plan.md", "Gets deleted. Riley Moore changed it since"],
      ["brief.md", "Gets deleted. Sam Taylor changed it since"],
      ["Launch", "Stays: other things are in it"],
    ]);
    expect(deletesOf(files)).toEqual(["deleteNode plan", "deleteNode brief"]);
    expect(last.last()).toMatchObject({ title: "Undid it in 2 of 3 files", text: "Other things are in Launch." });
  });

  it("leaves all of the folder when one thing in it has to stay", async () => {
    const files = launch();
    const { undo, asked, last } = desk(files, { agentAt: (id) => (id === "brief" ? "Otterflo" : null) });
    const result = await undo(launchRun);
    expect(asked).toEqual([]);
    expect(deletesOf(files)).toEqual([]);
    expect(last()).toMatchObject({ title: "Can't delete Launch", text: "Otterflo is still working on it. Try again when it's done." });
    expect(result.left).toHaveLength(3);
  });

  it("leaves the empty folder where it couldn't be brought back", async () => {
    const files = launch(false);
    const { undo, asked, last } = desk(files);
    await undo(launchRun);
    expect(asked[0]).toMatchObject({ title: "Undo this in 3 files?", text: "2 of them were made here, so they get deleted. They can't be brought back." });
    expect(deletesOf(files)).toEqual(["deleteNode plan", "deleteNode brief"]);
    expect(last()).toEqual({ title: "Undid it in 2 of 3 files", text: "Launch stays, since it couldn't be brought back." });
  });

  it("leaves a folder with more files than can come back, and all that is in it", async () => {
    const folderOf = (count: number) => {
      const files = new FakeFiles().folder("Marketing").folder("photos", "Marketing", "Photos").folder("old", "photos", "Old");
      const run = [made("old", null, "/Marketing/Photos/Old"), made("photos", null, "/Marketing/Photos")];
      for (let index = 0; index < count; index += 1) {
        files.file(`p${index}`, "", { parentId: index % 2 ? "photos" : "old", by: agent });
        run.unshift(made(`p${index}`, 1, `/Marketing/Photos/${index % 2 ? "" : "Old/"}p${index}.md`));
      }
      return { files, run };
    };
    const most = folderOf(2000);
    const one = desk(most.files);
    await one.undo(most.run);
    expect(one.asked).toEqual([{ title: "Delete Photos?", text: "The 2,000 files in it go with it. You can bring it back.", files: [], action: "Delete", deletes: true }]);
    expect(deletesOf(most.files)).toEqual(["deleteNode photos"]);

    const more = folderOf(2001);
    const two = desk(more.files);
    const result = await two.undo(more.run);
    expect(two.asked).toEqual([]);
    expect(deletesOf(more.files)).toEqual([]);
    expect(two.last()).toEqual({ title: "Can't delete Photos", text: "It holds more than 2,000 files, too many to bring back later, so it stays.", tone: "failed" });
    expect(result.left).toHaveLength(2003);
  });

  describe("in a design or a skill, which people see as one thing", () => {
    /** The agent changed the design's own file and made two artboards in it. */
    const inviteScreen = () => {
      const files = new FakeFiles().folder("Marketing").folder("invite", "Marketing", "Invite screen").folder("boards", "invite", "artboards");
      files.file("manifest", '{\n  "order": ["invite"]\n}\n', { parentId: "invite", name: "design.json", mediaType: "application/json" });
      files.save("manifest", '{\n  "order": ["invite", "phone", "bounced"]\n}\n', agent);
      for (const name of ["on-a-phone", "it-bounced"]) files.file(name, `<div>\n<p>${name}</p>\n</div>\n`, { parentId: "boards", name: `${name}.html`, mediaType: "text/html", by: agent });
      const at = "/Marketing/Invite screen";
      return { files, run: [changed("manifest", 1, 2, `${at}/design.json`), made("on-a-phone", 1, `${at}/artboards/on-a-phone.html`), made("it-bounced", 1, `${at}/artboards/it-bounced.html`)] };
    };

    it("asks about a design by its name, and says it that way", async () => {
      const { files, run } = inviteScreen();
      const { undo, asked, last, click } = desk(files);
      await undo(run);
      expect(asked[0]).toMatchObject({
        title: "Undo this in Invite screen?",
        text: "2 artboards were made here, so they get deleted. You can bring them back.",
        files: [
          { name: "Invite screen", note: null },
          { name: "On a phone", note: "Gets deleted" },
          { name: "It bounced", note: "Gets deleted" },
        ],
      });
      expect(last()).toMatchObject({ title: "Undid it in Invite screen", action: { label: "Put it back" } });
      await click();
      expect(last()).toMatchObject({ title: "Put it back in Invite screen", action: { label: "Undo it again" } });
      expect(files.text("on-a-phone")).toContain("on-a-phone");
    });

    it("says which part of a design stays", async () => {
      const { files, run } = inviteScreen();
      files.save("manifest", '{\n  "order": ["bounced", "phone", "invite"]\n}\n', riley);
      const { undo, asked, last } = desk(files);
      await undo(run.slice(0, 2));
      expect(asked[0]).toMatchObject({ title: "Undo this in Invite screen?", text: "1 artboard was made here, so it gets deleted. You can bring it back." });
      expect(last()).toMatchObject({ title: "Undid part of it in Invite screen", text: "Invite screen changed later." });
    });

    it("says that all of it is out when a part of it was before", async () => {
      const { files, run } = inviteScreen();
      const { undo, last } = desk(files, { isDeleted: (id) => files.text(id) === null });
      await undo(run[1]!);
      expect(last().title).toBe("Deleted On a phone of Invite screen");
      await undo(run);
      expect(last()).toMatchObject({ title: "Undid it in Invite screen", text: "On a phone was undone already." });
    });

    it("asks about a skill by its name", async () => {
      const files = new FakeFiles().folder("Marketing").folder("skill", "Marketing", "Launch email");
      for (const name of ["SKILL.md", "subject lines.md"]) files.file(name, "# One\n", { parentId: "skill", name }).save(name, "# Two\n", agent);
      const { undo, asked, last } = desk(files);
      await undo(["SKILL.md", "subject lines.md"].map((name) => changed(name, 1, 2, `/Marketing/Launch email/${name}`)));
      expect(asked[0]).toMatchObject({ title: "Undo this in Launch email?", text: null, files: [{ name: "Launch email" }, { name: "subject lines.md" }] });
      expect(last().title).toBe("Undid it in Launch email");
    });

    it("doesn't call a folder in it a file", async () => {
      const { files, run } = inviteScreen();
      files.folder("assets", "invite").file("logo", "x", { parentId: "assets", name: "logo.svg", mediaType: "image/svg+xml", by: agent });
      const { undo, asked } = desk(files, { answer: false });
      const withLogo = [run[0]!, made("assets", null, "/Marketing/Invite screen/assets"), made("logo", 1, "/Marketing/Invite screen/assets/logo.svg")];
      await undo(withLogo);
      expect(asked[0]).toMatchObject({ title: "Undo this in Invite screen?", text: "1 folder was made here, so it gets deleted. You can bring it back.", files: [{ name: "Invite screen" }, { name: "assets", note: "Gets deleted, with the file in it" }] });
      await undo([...withLogo, run[1]!]);
      expect(asked[1]).toMatchObject({ title: "Undo this in Invite screen?", text: "2 things were made here, so they get deleted. You can bring them back." });
    });

    it("counts files as soon as one is somewhere else", async () => {
      const { files, run } = inviteScreen();
      files.file("notes", "# One\n", { name: "notes.md" }).save("notes", "# Two\n", agent);
      const { undo, asked, last } = desk(files);
      await undo([changed("notes", 1, 2, "/Marketing/notes.md"), run[1]!]);
      expect(asked[0]).toMatchObject({ title: "Undo this in 2 files?", text: "1 of them was made here, so it gets deleted. You can bring it back.", files: [{ name: "notes.md" }, { name: "On a phone of Invite screen" }] });
      expect(last().title).toBe("Undid it in 2 files");
    });
  });

  it("asks for a design it made as one thing, with the pictures Otterflo drew of it", async () => {
    const files = new FakeFiles().folder("Marketing").folder("page", "Marketing", "Launch page").folder("boards", "page", "artboards");
    files.file("manifest", "{}\n", { parentId: "page", name: "design.json", mediaType: "application/json", by: agent });
    files.file("home", "<div>\n</div>\n", { parentId: "boards", name: "home.html", mediaType: "text/html", by: agent });
    files.file("index", "<!doctype html>\n", { parentId: "page", name: "index.html", mediaType: "text/html", by: agent });
    files.file("preview", "", { parentId: "page", name: "preview.png", mediaType: "image/png", by: riley });
    const run = [made("page", null, "/Marketing/Launch page"), made("boards", null, "/Marketing/Launch page/artboards"), made("manifest", 1, "/Marketing/Launch page/design.json"), made("home", 1, "/Marketing/Launch page/artboards/home.html"), made("index", 1, "/Marketing/Launch page/index.html")];
    const { undo, asked, last, click } = desk(files);
    await undo(run);
    expect(asked).toEqual([{ title: "Delete Launch page?", text: "You can bring it back.", files: [], action: "Delete", deletes: true }]);
    expect(deletesOf(files)).toEqual(["deleteNode page"]);
    await click();
    expect(last()).toMatchObject({ title: "Launch page is back", action: { label: "Delete it again" } });
    expect(files.text("home")).toBe("<div>\n</div>\n");
  });

  it("takes back what it moved into the folder it made, before the folder goes", async () => {
    const files = launch().file("old", "# Old\n", { by: riley });
    files.move("old", { parentId: "launch" });
    const moved: Change = { nodeId: "old", path: "/Marketing/Launch/old.md", kind: "moved", from: null, to: null, before: { parentId: "Marketing", name: "old.md" }, after: { parentId: "launch", name: "old.md" } };
    const { undo, asked, last } = desk(files);
    await undo([moved, ...launchRun]);
    expect(asked[0]!.files.map(({ name, note }) => [name, note])).toEqual([["old.md", "Moves back"], ["Launch", "Gets deleted, with the 2 files in it"]]);
    expect(files.path("old")).toBe("/Marketing/old.md");
    expect(files.text("old")).toBe("# Old\n");
    expect(files.text("plan")).toBeNull();
    expect(last()).toMatchObject({ title: "Undid it in 2 files" });
  });

  it("undoes all that was done to one file, the newest first, without asking", async () => {
    const files = pricing();
    agentEdits(files);
    files.save("pricing", files.text("pricing")!.replace("Ask us anything.", "Ask Riley anything."), riley);
    files.save("pricing", files.text("pricing")!.replace("Prices are in dollars.", "Prices are in euros."), agent);
    const { undo, asked, last } = desk(files);
    const result = await undo([changed("pricing", 3, 4), changed("pricing", 1, 2)]);
    expect(asked).toEqual([]);
    expect(files.text("pricing")).toBe(PAGE.replace("Ask us anything.", "Ask Riley anything."));
    expect(last()).toMatchObject({ title: "Undid it in pricing.md", action: { label: "Put it back" } });
    expect(result.undone).toHaveLength(2);
  });

  it("brings a file back before it undoes what was done to it", async () => {
    const files = pricing();
    agentEdits(files);
    files.remove("pricing");
    const { undo, last } = desk(files);
    await undo([deleted("pricing"), changed("pricing", 1, 2)]);
    expect(files.text("pricing")).toBe(PAGE);
    expect(last().title).toBe("Undid it in pricing.md");
  });
});

describe("when Otterflo itself makes a mistake", () => {
  const broken = () => {
    throw new TypeError("Cannot read properties of undefined (reading 'version')");
  };

  it("says so without the insides, keeps the rest going, and leaves a trace for a report", async () => {
    const seen = vi.spyOn(console, "error").mockImplementation(() => {});
    const files = pricing().file("faq", PAGE);
    agentEdits(files);
    files.save("faq", PAGE.replace("One plan.", "Two plans."), agent);
    const { undo, last } = desk(files, { agentAt: (id) => (id === "faq" ? broken() : null) });
    const result = await undo([changed("pricing", 1, 2), changed("faq", 1, 2)]);
    expect(files.text("pricing")).toBe(PAGE);
    expect(last()).toMatchObject({ title: "Undid it in 1 of 2 files", text: "faq.md: Something went wrong." });
    expect(result.left).toMatchObject([{ why: "refused", text: "Something went wrong. Try again." }]);
    expect(seen).toHaveBeenCalledWith(expect.any(TypeError));
    seen.mockRestore();
  });

  it("never throws, and can be clicked again", async () => {
    const seen = vi.spyOn(console, "error").mockImplementation(() => {});
    const files = pricing();
    agentEdits(files);
    let isBroken = true;
    const { undo, last } = desk(files, { isUnsaved: () => (isBroken ? broken() : false) });
    const result = await undo(changed("pricing", 1, 2));
    expect(last()).toEqual({ title: "Can't undo this", text: "Something went wrong. Try again.", tone: "failed" });
    expect(result).toEqual({ undone: [], gone: [], left: [{ change: changed("pricing", 1, 2), why: "refused", text: "Something went wrong. Try again." }], back: [], canceled: false });
    expect(seen).toHaveBeenCalledWith(expect.any(TypeError));
    seen.mockRestore();
    isBroken = false;
    await undo(changed("pricing", 1, 2));
    expect(files.text("pricing")).toBe(PAGE);
  });
});

describe("the caller", () => {
  it("hears when it is undone, and when it was put back from the message", async () => {
    const files = pricing();
    agentEdits(files);
    const heard: boolean[] = [];
    const { undo, click } = desk(files);
    await undo(changed("pricing", 1, 2), { onSettled: (isUndone) => heard.push(isUndone) });
    expect(heard).toEqual([true]);
    await click();
    expect(heard).toEqual([true, false]);
    await click();
    expect(heard).toEqual([true, false, true]);
  });

  it("hears nothing when nothing happened, and that it is gone when it was", async () => {
    const files = pricing();
    agentEdits(files);
    files.save("pricing", files.text("pricing")!.replace("Two plans.", "Three plans."), riley);
    const heard: boolean[] = [];
    const onSettled = (isUndone: boolean) => heard.push(isUndone);
    const { undo } = desk(files);
    await undo(changed("pricing", 1, 2), { onSettled });
    expect(heard).toEqual([]);
    files.save("pricing", PAGE, riley);
    await undo(changed("pricing", 1, 2), { onSettled });
    expect(heard).toEqual([true]);
  });
});

describe("the workspace's own Guide", () => {
  const by = (author: Author) => ({ userId: author.userId, name: author.name, agent: author.agent ?? null, device: null, runId: author.runId ?? null, connectionId: null });

  function guide() {
    const saved: InstructionVersion[] = [];
    const add = (content: string, author: Author) => {
      saved.unshift({ version: saved.length + 1, content, reason: null, restoredFrom: null, createdAt: "2026-12-26T09:00:00.000Z", createdBy: by(author), approvedBy: null });
      return saved[0]!;
    };
    const put = async (_workspace: string, scope: "workspace" | "personal", content: string, base: number) => {
      if (saved[0]!.version !== base) throw new ApiError("api", 409, "conflict", "The workspace's Guide changed since.");
      const { version } = add(content, alex);
      return { scope, content, version, updatedAt: "2026-12-26T09:00:00.000Z", updatedBy: by(alex) };
    };
    return { saved, add, storage: guideStorage("w1", async () => [...saved], put) };
  }

  it("loses only what the agent changed", async () => {
    const { saved, add, storage } = guide();
    add("# How we work\n\nPlain words.\n\nNo jargon.\n", alex);
    add("# How we work\n\nPlain words, always.\n\nNo jargon.\n", agent);
    add("# How we work\n\nPlain words, always.\n\nNo jargon at all.\n", riley);
    const { undo, last, click } = desk(new FakeFiles(), { storageOf: () => storage, canWrite: () => true });
    await undo(guideChange(1));
    expect(saved[0]).toMatchObject({ version: 4, content: "# How we work\n\nPlain words.\n\nNo jargon at all.\n" });
    expect(last()).toMatchObject({ title: "Undid it in the Guide", action: { label: "Put it back" } });
    await click();
    expect(saved[0]!.content).toBe("# How we work\n\nPlain words, always.\n\nNo jargon at all.\n");
    expect(GUIDE).toBe(guideChange(1).nodeId);
  });

  it("looks again when someone saves it in between, and says who may change it", async () => {
    const { saved, add, storage } = guide();
    add("# How we work\n\nPlain words.\n", alex);
    add("# How we work\n\nPlain words, always.\n", agent);
    let once = 1;
    const racing = { ...storage, putBack: async (...input: Parameters<typeof storage.putBack>) => {
      if (once-- > 0) add("# How we work\n\nPlain words, always.\n\nMine.\n", riley);
      return storage.putBack(...input);
    } };
    const { undo } = desk(new FakeFiles(), { storageOf: () => racing, canWrite: () => true });
    await undo(guideChange(1));
    expect(saved[0]!.content).toBe("# How we work\n\nPlain words.\n\nMine.\n");

    const refusing = { ...storage, save: async () => Promise.reject(new ApiError("api", 403, "forbidden", "Only owners and admins can change the workspace's Guide.")) };
    add("# How we work\n\nPlain words, please.\n\nMine.\n", agent);
    add("# How we work\n\nPlain words, please.\n\nMine too.\n", riley);
    const { undo: tryIt, last } = desk(new FakeFiles(), { storageOf: () => refusing, canWrite: () => true });
    await tryIt(guideChange(saved[0]!.version - 2));
    expect(last()).toMatchObject({ title: "Can't undo it in the Guide", text: "Only owners and admins can change the workspace's Guide." });
  });

  it("offers no file to look at when the same words changed again: the Guide isn't one", async () => {
    const { saved, add, storage } = guide();
    add("# How we work\n\nPlain words.\n", alex);
    add("# How we work\n\nShort words.\n", agent);
    add("# How we work\n\nShort, plain words.\n", riley);
    const { undo, last } = desk(new FakeFiles(), { storageOf: () => storage, canWrite: () => true });
    await undo(guideChange(1));
    expect(saved).toHaveLength(3);
    expect(last()).toEqual({ title: "Can't undo it in the Guide", text: "Someone changed the same words later, so this can't be undone by itself.", tone: "failed" });
  });
});
