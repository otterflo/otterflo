import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ChatMembers } from "../api";
import { chatNames, MentionText } from "../mention-text";
import { AGENTS } from "./box-fixtures";

/* The names in a person's message, drawn in the link color where they stand. */

const names = [{ name: "Sam" }, { name: "Sam Taylor" }, { name: "Riley Moore" }, { name: "Otterflo" }];
const drawn = (text: string) => renderToStaticMarkup(createElement(MentionText, { text, names }));
const name = (text: string) => `<span class="text-link">${text}</span>`;

describe("names in a message", () => {
  it("wear the link color, and every other word stays as it is", () => {
    expect(drawn("@Otterflo what would that push back?")).toBe(`${name("@Otterflo")} what would that push back?`);
    expect(drawn("Could they move up too, @Riley Moore?")).toBe(`Could they move up too, ${name("@Riley Moore")}?`);
    expect(drawn("(@sam taylor and @Sam)\n@Riley Moore: yes")).toBe(`(${name("@sam taylor")} and ${name("@Sam")})\n${name("@Riley Moore")}: yes`);
  });

  it("are only the names of people and agents here", () => {
    for (const text of ["", "Nobody is named", "Write to sam@acme.example", "@Samantha isn't Sam", "@everyone", "a@Otterflo"]) expect(drawn(text)).toBe(text.replace("'", "&#x27;"));
  });

  it("draws markup a person typed as the words they typed", () => {
    expect(drawn("<b>@Otterflo</b>")).toBe("&lt;b&gt;@Otterflo&lt;/b&gt;");
    expect(drawn("<b> @Otterflo")).toBe(`&lt;b&gt; ${name("@Otterflo")}`);
  });

  it("knows everyone in the chat, the reader among them, and the agents", () => {
    const members = {
      creator: { userId: "u-riley", name: "Riley Moore", image: null },
      members: [{ userId: "u-alex", name: "Alex Morgan", image: null, access: "reply" }],
    } as unknown as ChatMembers;
    expect(chatNames(members, AGENTS).map((each) => each.name)).toEqual(expect.arrayContaining(["Riley Moore", "Alex Morgan", "Otterflo"]));
    // A chat of one's own, and one whose people are still loading.
    expect(chatNames(null, AGENTS)).toHaveLength(AGENTS.length);
    expect(chatNames(undefined, [])).toEqual([]);
  });
});
