import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { node } from "@/test/fixtures";
import type { FileEntry } from "@/lib/tree/tree-state";
import { listPlace, MentionList, type Mentionable, mentionOptions, type MentionOption, repeatedNames } from "../mention-list";
import { AGENTS } from "./box-fixtures";

/* The list "@" opens at the message box: who and what is in it, in which order, and where it goes. */

const file = (name: string, folder = "/Marketing"): FileEntry => {
  const path = `${folder}/${name}`;
  return { node: node({ id: path, name, parentId: "m", rootId: "m", path }), path };
};
const person = (id: string, name: string): Mentionable => ({ kind: "person", id, name, image: null });
const agents: Mentionable[] = AGENTS.map((each) => ({ kind: "agent", id: each.id, name: each.name, agent: each }));
const named = (options: MentionOption[]) => options.map(({ kind, name }) => `${kind} ${name}`);

describe("what @ offers", () => {
  const people = [person("u-sam", "Sam Taylor"), person("u-dana", "Dana Brooks")];
  const files = [file("plan.md"), file("samples.csv"), file("otterflo.md"), file("notes.md", "/Sales/Sam")];

  it("lists the chat's people, the agents, then files", () => {
    expect(named(mentionOptions("", [...people, ...agents], files))).toEqual([
      "person Sam Taylor",
      "person Dana Brooks",
      "agent Otterflo",
      "agent Codex",
      "file plan.md",
      "file samples.csv",
      "file otterflo.md",
      "file notes.md",
    ]);
  });

  it("keeps that order for what is typed: a person, an agent and a file of one name are three options; a folder's name finds its files last", () => {
    expect(named(mentionOptions("sam", [...people, ...agents], files))).toEqual(["person Sam Taylor", "file samples.csv", "file notes.md"]);
    expect(named(mentionOptions("otterflo", [...people, ...agents], files))).toEqual(["agent Otterflo", "file otterflo.md"]);
    expect(mentionOptions("nobody", [...people, ...agents], files)).toEqual([]);
  });

  it("puts nobody over the file they type: ↵ takes the first, and it would name a person for the letters inside their name", () => {
    const here = [person("u-avery", "Avery Cole"), ...people, ...agents];
    expect(named(mentionOptions("role", here, [file("roles.md"), file("plan.md")]))).toEqual(["file roles.md"]);
    expect(named(mentionOptions("flo", here, [file("invite-flow.md")]))).toEqual(["file invite-flow.md"]);
    // By how a word of the name begins they are found, and stand first.
    expect(named(mentionOptions("co", here, [file("costs.csv")]))).toEqual(["person Avery Cole", "agent Codex", "file costs.csv"]);
  });

  it("is short however many there are", () => {
    const many = Array.from({ length: 500 }, (_, at) => file(`report-${at}.md`));
    const crowd = Array.from({ length: 40 }, (_, at) => person(`u-${at}`, `Sam ${at}`));
    const started = performance.now();
    const options = mentionOptions("", [...crowd, ...agents], many);
    expect(options.filter(({ kind }) => kind === "person")).toHaveLength(5);
    expect(options.filter(({ kind }) => kind === "file")).toHaveLength(8);
    expect(mentionOptions("report-49", [...crowd, ...agents], many)[0]!.name).toBe("report-49.md");
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("knows which names two people have", () => {
    expect([...repeatedNames([person("u-1", "Sam Taylor"), person("u-2", "Sam Taylor"), person("u-3", "Dana Brooks"), ...agents, { ...agents[0]!, id: "other" } as Mentionable])]).toEqual(["Sam Taylor"]);
  });
});

describe("where the list goes", () => {
  const window_ = { top: 0, bottom: 900 };

  it("is above the box while all of it fits there", () => {
    expect(listPlace({ top: 740, bottom: 884 }, window_)).toEqual({ side: "above", height: 288 });
  });

  it("is under it where there is no room above, as on Home", () => {
    expect(listPlace({ top: 126, bottom: 248 }, window_)).toEqual({ side: "below", height: 288 });
  });

  it("takes the side with more room in a low window, and is as high as fits", () => {
    expect(listPlace({ top: 240, bottom: 380 }, { top: 48, bottom: 400 })).toEqual({ side: "above", height: 184 });
    expect(listPlace({ top: 60, bottom: 200 }, { top: 48, bottom: 400 })).toEqual({ side: "below", height: 192 });
    // Never so low that nobody could pick from it.
    expect(listPlace({ top: 60, bottom: 200 }, { top: 48, bottom: 240 }).height).toBe(96);
  });
});

describe("the list", () => {
  const draw = (options: MentionOption[], change: Partial<Parameters<typeof MentionList>[0]> = {}) =>
    renderToStaticMarkup(
      createElement(MentionList, { listId: "list", options, query: "", activeIndex: 0, loaded: true, onPick: () => undefined, detailOf: ({ id }) => (id === "u-sam" ? "sam@acme.example" : null), ...change }),
    );

  it("groups them under their names, a face for someone without a picture, one option highlighted", () => {
    const html = draw(mentionOptions("", [person("u-sam", "Sam Taylor"), ...agents], [file("plan.md")]));
    for (const heading of ["People", "Agents", "Files"]) expect(html).toContain(`>${heading}</div>`);
    expect(html).toContain('aria-label="People, agents and files"');
    expect(html).toContain(">sam@acme.example<");
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html.match(/role="option"/g)).toHaveLength(4);
  });

  it("says when files load, when there are none, and when nothing is called that", () => {
    expect(draw([], { loaded: false })).toContain("Loading files");
    expect(draw([])).toContain("No files yet");
    expect(draw([], { query: "zzz" })).toContain("Nothing here is called “zzz”");
    expect(draw(mentionOptions("", [], [file("plan.md")]))).toContain('aria-label="Files"');
  });
});
