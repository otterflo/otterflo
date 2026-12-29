import { describe, expect, it } from "vitest";
import type { Message } from "@/lib/api/types";
import { answerPieces, lastWords, type AnswerPiece } from "../answer";

const texts = (pieces: readonly AnswerPiece[]) => pieces.flatMap((piece) => (piece.kind === "text" ? [piece.text] : piece.rows.map((row) => row.text)));
const labels = (pieces: readonly AnswerPiece[]) => pieces.flatMap((piece) => (piece.kind === "text" ? [piece.label] : piece.rows.map((row) => row.label)));

describe("what a run wrote, in pieces", () => {
  it("is one piece for one paragraph", () => {
    const pieces = answerPieces("Seven bugs, nine customers. Posted at 8:41 AM.\n");
    expect(pieces).toEqual([{ kind: "text", id: "0", text: "Seven bugs, nine customers. Posted at 8:41 AM.", label: "Seven bugs, nine customers. Posted at…", isHeading: false, isRow: false, number: null }]);
  });

  it("has each item of a list by itself, called by the bold words it starts with", () => {
    const pieces = answerPieces("Nine customers this week:\n\n- **Kestrel**: the list is slow\n- **Pinecrest.** Dates show in UTC\n  - and exports lost 31 notes\n- Tidewell can't invite anybody");
    expect(texts(pieces)).toEqual(["Nine customers this week:", "**Kestrel**: the list is slow", "**Pinecrest.** Dates show in UTC\n- and exports lost 31 notes", "Tidewell can't invite anybody"]);
    expect(labels(pieces)).toEqual(["Nine customers this week:", "Kestrel", "Pinecrest", "Tidewell can't invite anybody"]);
    expect(pieces.map((piece) => piece.kind === "text" && piece.isRow)).toEqual([false, true, true, true]);
  });

  it("keeps the numbers of a list, from where it starts", () => {
    const pieces = answerPieces("3. Slow list\n4. Lost notes");
    expect(pieces.map((piece) => piece.kind === "text" && piece.number)).toEqual(["3.", "4."]);
  });

  it("keeps the box of an item to tick", () => {
    const [done, open] = answerPieces("- [x] **Tell Kestrel**\n- [ ] Tell Tidewell");
    expect(done).toMatchObject({ text: "- [x] **Tell Kestrel**", label: "Tell Kestrel", number: null });
    expect(open).toMatchObject({ text: "- [ ] Tell Tidewell", label: "Tell Tidewell" });
  });

  it("has each row of a table by itself, under its head", () => {
    const [table] = answerPieces("| Customer | Bug |\n| --- | --- |\n| **Kestrel** | Slow list |\n| Pinecrest | Dates |");
    expect(table).toEqual({
      kind: "table",
      head: ["Customer", "Bug"],
      rows: [
        { id: "0", text: "**Kestrel** | Slow list", label: "Kestrel", cells: ["**Kestrel**", "Slow list"] },
        { id: "1", text: "Pinecrest | Dates", label: "Pinecrest", cells: ["Pinecrest", "Dates"] },
      ],
    });
  });

  it("keeps a heading, a quote and code whole, and leaves out lines and HTML", () => {
    const pieces = answerPieces("## This week\n\n---\n\n> Said Riley\n\n<div>hidden</div>\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```");
    expect(texts(pieces)).toEqual(["## This week", "> Said Riley", "```ts\nconst a = 1;\n\nconst b = 2;\n```"]);
    expect(labels(pieces)).toEqual(["This week", "Said Riley", "const a = 1; const b = 2;"]);
    expect(pieces[0]).toMatchObject({ isHeading: true });
  });

  it("doesn't call a record by its data", () => {
    expect(labels(answerPieces('```record\n{"title":"Kestrel"}\n```'))).toEqual(["A record"]);
  });

  it("gives a link that is written below what it leads to", () => {
    const pieces = answerPieces("See [the sheet][1].\n\nNothing else.\n\n[1]: https://acme.example/bugs");
    expect(texts(pieces)).toEqual(["See [the sheet][1].\n\n[1]: https://acme.example/bugs", "Nothing else."]);
  });

  it("is nothing for nothing", () => {
    expect(answerPieces("")).toEqual([]);
    expect(answerPieces("\n\n---\n")).toEqual([]);
  });
});

const message = (part: Partial<Message>): Message => ({ id: "m", chatId: "c", role: "assistant", content: "", attachments: [], author: { userId: null, name: "Otterflo" } as Message["author"], createdAt: "2026-12-21T14:40:06.000Z", ...part });

describe("the words a run ended with", () => {
  it("are its last message, not what an agent it started reported", () => {
    const messages = [message({ id: "1", role: "user", content: "Count the bugs." }), message({ id: "2", content: "I'll look." }), message({ id: "3", content: "Seven bugs." }), message({ id: "4", content: "Done with mine.", source: "report" })];
    expect(lastWords(messages)?.id).toBe("3");
  });

  it("can be hidden, and an empty message is none", () => {
    expect(lastWords([message({ id: "1", content: "Seven bugs." }), message({ id: "2", hidden: true, sources: ["Finance"] })])?.id).toBe("2");
    expect(lastWords([message({ id: "1", content: "  " })])).toBeNull();
    expect(lastWords([])).toBeNull();
  });
});
