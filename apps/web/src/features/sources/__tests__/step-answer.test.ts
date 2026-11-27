import { describe, expect, it } from "vitest";
import { answerMeta, cutNote, maskedFor, parseStepAnswer, type QueryStepAnswer } from "../step-answer";

const SOURCE = { id: "src-1", name: "Larkspur" };

const query = (over: Record<string, unknown> = {}) => ({
  tool: "query_source",
  source: SOURCE,
  sql: "SELECT id, email FROM contacts",
  columns: [
    { name: "id", type: "int8", masked: false },
    { name: "email", type: "text", masked: true },
  ],
  rows: [
    [1, "a•••@quillfeather.example"],
    [2, "b•••@marrowby.example"],
  ],
  rowCount: 2,
  shown: 2,
  truncated: false,
  audience: { id: "aud-finance", name: "Finance" },
  elapsedMs: 38,
  ...over,
});

describe("step answers", () => {
  it("reads a query's answer as the API sends it", () => {
    expect(parseStepAnswer(query())).toEqual({
      tool: "query_source",
      source: SOURCE,
      sql: "SELECT id, email FROM contacts",
      result: {
        columns: query().columns,
        rows: query().rows,
        rowCount: 2,
        truncated: false,
        audience: { id: "aud-finance", name: "Finance" },
        elapsedMs: 38,
      },
      shown: 2,
    });
  });

  it("reads a description, with types only where the call named a table", () => {
    const answer = parseStepAnswer({
      tool: "describe_source",
      source: SOURCE,
      audience: { id: null, name: "Default" },
      table: "contacts",
      tables: [{ name: "contacts", rows: 120, columns: [{ name: "id", masked: false, type: "int8" }, { name: "email", masked: true }] }],
      tableCount: 1,
    });
    expect(answer).toEqual({
      tool: "describe_source",
      source: SOURCE,
      audience: { id: null, name: "Default" },
      table: "contacts",
      tables: [{ name: "contacts", rows: 120, columns: [{ name: "id", masked: false, type: "int8" }, { name: "email", masked: true }] }],
      tableCount: 1,
    });
    expect(answerMeta(answer!)).toBe("contacts: 2 columns");
    expect(answerMeta({ ...answer!, table: null, tableCount: 3 } as never)).toBe("3 tables");
  });

  it("drops what isn't an answer", () => {
    expect(parseStepAnswer(undefined)).toBeNull();
    expect(parseStepAnswer({ tool: "read_file", source: SOURCE })).toBeNull();
    expect(parseStepAnswer(query({ source: null }))).toBeNull();
    expect(parseStepAnswer(query({ rows: "nope" }))).toBeNull();
  });

  it('says "4 rows · 38 ms", and "first N of M" when the API kept fewer rows', () => {
    const answer = parseStepAnswer(query()) as QueryStepAnswer;
    expect(answerMeta(answer)).toBe("2 rows · 38 ms");
    expect(cutNote(answer)).toBeNull();
    const cut = parseStepAnswer(query({ rowCount: 250, rows: Array.from({ length: 200 }, (_, i) => [i, "x"]) })) as QueryStepAnswer;
    expect(cut.shown).toBe(200);
    expect(cutNote(cut)).toBe("First 200 of 250 rows shown");
  });

  it("says whom the rows were masked for: you, or the run's person", () => {
    expect(maskedFor({ userId: "u1", name: "Rowan Alder" }, "u1")).toBe("you");
    expect(maskedFor({ userId: "u1", name: "Rowan Alder" }, "u2")).toBe("Rowan");
    expect(maskedFor(null, "u2")).toBe("you");
  });
});
