import { describe, expect, it } from "vitest";
import { DEAL_RECORD, emailRecord, manyRows, RFI_RECORDS } from "../fixtures";
import { endsInRecord, parseRecord, RECORD_LIMITS, ROWS_KEPT, safeUrl, type RecordSet, type SingleRecord } from "../record-parse";

/*
 * The `record` block's contract: what a valid block reads as, what is dropped (unknown keys, bad
 * links, bad tones), what is capped, and what isn't a record at all.
 */

const parse = (value: unknown) => parseRecord(JSON.stringify(value));
const NOW = new Date("2026-12-14T12:00:00Z");

describe("a single record", () => {
  it("reads an email with every part", () => {
    const record = parse(emailRecord(NOW)) as SingleRecord;
    expect(record.shape).toBe("one");
    expect(record.source).toEqual({ plugin: "Mail", account: "sam@acme.example", url: "https://mail.acme.example/messages/4821" });
    expect(record.kind).toBe("email");
    expect(record.title).toBe("Renewal terms for next year");
    expect(record.subtitle).toBe("Dana Brooks");
    expect(record.person).toEqual({ name: "Dana Brooks" });
    expect(record.amount).toBeNull();
    expect(record.meta).toBe("To Sam Taylor · Cc Alex Morgan");
    expect(record.body).toContain("move billing to annual");
    expect(record.attachments).toEqual([{ name: "Order form 2027.pdf", size: "220 KB", url: "https://mail.acme.example/messages/4821/attachments/1" }]);
    expect(Date.parse(record.when!)).not.toBeNaN();
  });

  it("reads a deal's fields with their tones, and the agent's note", () => {
    const record = parse(DEAL_RECORD) as SingleRecord;
    expect(record.amount).toBe("$48,000");
    expect(record.fields).toHaveLength(8);
    expect(record.fields[0]).toEqual({ label: "Stage", value: "Negotiation", tone: "warning" });
    expect(record.fields[1]).toEqual({ label: "Close date", value: "Dec 22", tone: null });
    expect(record.note).toContain("hasn't been updated yet");
  });

  it("ignores unknown keys and keeps a date's words when they aren't ISO", () => {
    const record = parse({ source: { plugin: "Calendar", secret: "x" }, title: "Site walk", when: "Thu 10:00", html: "<b>hi</b>", extra: { a: 1 } }) as SingleRecord;
    expect(record).not.toHaveProperty("html");
    expect(record).not.toHaveProperty("extra");
    expect(record.source).toEqual({ plugin: "Calendar", account: null, url: null });
    expect(record.when).toBe("Thu 10:00");
  });

  it("keeps a day a day, whatever the time zone", () => {
    const at = (when: string) => (parse({ source: { plugin: "Calendar" }, title: "Site walk", when }) as SingleRecord).when;
    expect(at("2026-12-14")).toBe("2026-12-14");
    expect(at("2026-12-14T09:12:00+01:00")).toBe("2026-12-14T08:12:00.000Z");
    expect(at("2026-14-41")).toBeNull();
  });

  it("reads numbers as text and drops tones it doesn't know", () => {
    const record = parse({ source: { plugin: "CRM" }, title: "Deal", amount: 48000, fields: [{ label: "Seats", value: 75, tone: "purple" }, { label: "", value: "x" }, "junk"] }) as SingleRecord;
    expect(record.amount).toBe("48,000");
    expect(record.fields).toEqual([{ label: "Seats", value: "75", tone: null }]);
  });

  it("drops links that aren't http(s)", () => {
    const record = parse({
      source: { plugin: "Mail", url: "javascript:alert(1)" },
      title: "Hi",
      attachments: [
        { name: "a.pdf", url: "data:text/html,<script>" },
        { name: "b.pdf", url: "/relative/path" },
        { name: "c.pdf", url: "https://user:pass@acme.example/c.pdf" },
        { name: "d.pdf", url: "https://acme.example/d.pdf" },
      ],
    }) as SingleRecord;
    expect(record.source.url).toBeNull();
    expect(record.attachments.map((file) => file.url)).toEqual([null, null, null, "https://acme.example/d.pdf"]);
    expect(safeUrl("ftp://acme.example/x")).toBeNull();
    expect(safeUrl("HTTPS://acme.example/x")).toBe("https://acme.example/x");
  });

  it("caps every string and list", () => {
    const long = "x".repeat(1_000);
    const record = parse({
      source: { plugin: long, account: long },
      title: long,
      meta: long,
      note: long,
      body: "y".repeat(30_000),
      fields: Array.from({ length: 40 }, (_, index) => ({ label: `F${index}`, value: long })),
      attachments: Array.from({ length: 40 }, (_, index) => ({ name: `f${index}.pdf` })),
    }) as SingleRecord;
    expect(record.source.plugin.length).toBe(RECORD_LIMITS.plugin);
    expect(record.title.length).toBe(RECORD_LIMITS.title);
    expect(record.title.endsWith("…")).toBe(true);
    expect(record.meta!.length).toBe(RECORD_LIMITS.meta);
    expect(record.note!.length).toBe(RECORD_LIMITS.note);
    expect(record.body!.length).toBe(RECORD_LIMITS.body);
    expect(record.fields).toHaveLength(RECORD_LIMITS.fields);
    expect(record.fields[0]!.value.length).toBe(RECORD_LIMITS.value);
    expect(record.attachments).toHaveLength(RECORD_LIMITS.attachments);
  });

  it("collapses a single line's spaces and keeps a body's line breaks", () => {
    const record = parse({ source: { plugin: " Mail " }, title: "Renewal\n\tterms", body: "Line one\r\nLine two" }) as SingleRecord;
    expect(record.source.plugin).toBe("Mail");
    expect(record.title).toBe("Renewal terms");
    expect(record.body).toBe("Line one\nLine two");
  });
});

describe("many records", () => {
  it("reads a table's columns and rows, with tones, text and links", () => {
    const set = parse(RFI_RECORDS) as RecordSet;
    expect(set.shape).toBe("many");
    expect(set.columns).toEqual(["RFI", "Subject", "Ball in court", "Due"]);
    expect(set.rows).toHaveLength(5);
    expect(set.total).toBe(5);
    expect(set.rows[0]!.cells).toEqual(["#142", "Ceiling height at the level 3 corridor", "Architect", "Overdue"]);
    expect(set.rows[0]!.tones).toEqual([null, null, null, "destructive"]);
    expect(set.rows[0]!.url).toBe("https://projects.acme.example/hq-fit-out/rfis/142");
    expect(set.rows[0]!.body).toContain("Can the ceiling drop");
  });

  it("pads short rows, cuts long ones, and skips empty ones", () => {
    const set = parse({ source: { plugin: "DB" }, title: "Rows", columns: ["A", "B"], rows: [{ cells: ["1"] }, { cells: ["1", "2", "3"] }, { cells: [] }, { nope: true }] }) as RecordSet;
    expect(set.rows.map((row) => row.cells)).toEqual([
      ["1", ""],
      ["1", "2"],
    ]);
    expect(set.total).toBe(2);
  });

  it("keeps at most ROWS_KEPT rows and counts them all", () => {
    const set = parse(manyRows(ROWS_KEPT + 30)) as RecordSet;
    expect(set.rows).toHaveLength(ROWS_KEPT);
    expect(set.total).toBe(ROWS_KEPT + 30);
  });

  it("caps the columns", () => {
    const set = parse({ source: { plugin: "DB" }, title: "Wide", columns: Array.from({ length: 12 }, (_, index) => `C${index}`), rows: [{ cells: ["x"] }] }) as RecordSet;
    expect(set.columns).toHaveLength(RECORD_LIMITS.columns);
    expect(set.rows[0]!.cells).toHaveLength(RECORD_LIMITS.columns);
  });
});

describe("an answer that ends inside a record", () => {
  it.each([
    ["a block that isn't closed", 'Dana replied:\n\n```record\n{"source":{', true],
    ["a block that just began", "```record", true],
    ["a closed block", "```record\n{}\n```", false],
    ["a closed block, then another that isn't", "```record\n{}\n```\n\nAnd:\n\n```record\n{", true],
    ["code of another kind", '```json\n{"record":', false],
    ["a fence inside other code", "````md\n```record\n{", false],
    ["no block", "Nothing yet", false],
  ])("%s", (_, text, coming) => {
    expect(endsInRecord(text)).toBe(coming);
  });
});

describe("what isn't a record", () => {
  it.each([
    ["not JSON", '{"source":{"plugin":"Mail"},"title":"Cut'],
    ["an array", "[1,2]"],
    ["a string", '"hello"'],
    ["no source", '{"title":"Hi"}'],
    ["no plugin", '{"source":{"account":"sam@acme.example"},"title":"Hi"}'],
    ["no title", '{"source":{"plugin":"Mail"}}'],
    ["a blank title", '{"source":{"plugin":"Mail"},"title":"   "}'],
    ["columns without rows", '{"source":{"plugin":"DB"},"title":"T","columns":["A"]}'],
    ["rows without columns", '{"source":{"plugin":"DB"},"title":"T","rows":[{"cells":["1"]}]}'],
    ["only empty rows", '{"source":{"plugin":"DB"},"title":"T","columns":["A"],"rows":[{"cells":[""]}]}'],
  ])("%s is null", (_, text) => {
    expect(parseRecord(text)).toBeNull();
  });

  it("is null for a block too long to read", () => {
    expect(parseRecord(JSON.stringify({ source: { plugin: "Mail" }, title: "Big", body: "x".repeat(RECORD_LIMITS.block) }))).toBeNull();
  });
});
