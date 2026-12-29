import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { writeStored } from "@/lib/local-storage";
import { markdownComponents, markdownElement } from "@/lib/markdown/renderer";
import { CAMPAIGN_RECORDS, DEAL_RECORD, emailRecord, INVALID_BLOCKS, manyRows, recordFence, RFI_RECORDS, TICKET_RECORDS } from "../fixtures";
import { RecordActionsContext, type RecordActions } from "../record-actions";
import { parseRecord, type RecordSet } from "../record-parse";
import { RecordComingContext, withRecordParts } from "../record-parts";
import { recordStateKey } from "../record-state";
import { nameColumn, tableColumns } from "../record-table";

/*
 * Record blocks in an answer, as they render (server-side, no browser): a ```record block is a
 * card, open, with its parts; any other block, and a block that isn't a record, stays code.
 */

const parts = withRecordParts()(markdownComponents({ policy: { origins: [] }, base: "http://localhost", size: "chat" }));

const ACTIONS: RecordActions = {
  scope: { workspaceId: "w1", chatId: "c1" },
  saveFile: async () => ({ nodeId: "n1", path: "Private/x.md" }),
  openFile: () => undefined,
  makeTask: () => undefined,
  makeTasks: { team: "Operations", run: async () => [] },
};

const html = (text: string, actions: RecordActions | null = ACTIONS) => {
  const tree: ReactElement = markdownElement(text, parts);
  return renderToStaticMarkup(actions ? createElement(RecordActionsContext, { value: actions }, tree) : tree);
};

/** What is there to read: the words, without the markup. */
const words = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const setOf = (value: unknown) => parseRecord(JSON.stringify(value)) as RecordSet;

describe("record blocks in an answer", () => {
  it("draws an email open, with where it is from, its body, attachment and actions", () => {
    const out = html(`Dana replied:\n\n${recordFence(emailRecord())}`);
    expect(out).toContain('data-plugin-record="one"');
    expect(words(out)).toContain("Dana Brooks · Mail · 9:12 AM");
    expect(out).toContain("From Mail · sam@acme.example");
    expect(out).toContain('aria-expanded="true"');
    expect(out).toContain("To Sam Taylor · Cc Alex Morgan");
    expect(out).toContain("Order form 2027.pdf");
    expect(out).toContain("Save to Files");
    expect(out).toContain("Make a task");
    expect(out).toContain('href="https://mail.acme.example/messages/4821" target="_blank" rel="noopener noreferrer"');
    expect(out).not.toContain("<pre");
  });

  it("draws a deal's amount, every field with its name, and the agent's note", () => {
    const out = html(recordFence(DEAL_RECORD));
    expect(words(out)).toContain("Deal · CRM · $48,000");
    for (const { label, value } of DEAL_RECORD.fields) expect(words(out)).toContain(`${label} ${value}`);
    expect(out).toContain("hasn&#x27;t been updated yet");
    // Something the agent marks is there to see, but not in amber: that says that something waits for the reader.
    expect(out).toMatch(/<span class="font-medium">Negotiation<\/span>/);
    expect(out).not.toContain("text-warning");
  });

  it("is closed once it is saved, and says where it went", () => {
    const text = JSON.stringify(emailRecord(new Date("2026-12-14T12:00:00Z")), null, 1);
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) });
    writeStored(recordStateKey(ACTIONS.scope, text), { file: { nodeId: "n1", path: "Private/renewal-terms.md" } });
    const out = html(recordFence(text));
    vi.unstubAllGlobals();
    expect(out).toContain('aria-expanded="false"');
    expect(out).toContain("Saved to Private/renewal-terms.md");
    expect(out).toContain('title="Open Private/renewal-terms.md"');
    expect(words(out)).toContain("Renewal terms for next year Dana Brooks · Mail");
    expect(out).not.toContain("Save to Files");
  });

  it("draws many records as one table, each value with its column's name, and what can be done with them", () => {
    const out = html(recordFence(RFI_RECORDS));
    expect(out).toContain('data-plugin-record="many"');
    expect(words(out)).toContain("Open RFIs 5 Projects · Acme HQ fit-out");
    expect(out.match(/role="columnheader"/g)).toHaveLength(4);
    // Where the columns don't fit beside each other, the name of the column stands with the value.
    expect(words(out)).toContain("RFI #145 Fire-rated door hardware substitution Ball in court Alex Morgan Due Dec 16");
    expect(out).toContain("Save as table");
    expect(out).toContain("Make tasks");
    expect(out.match(/aria-expanded="false"/g)).toHaveLength(5);
  });

  it("shows the first 50 rows, and how many more there are", () => {
    const out = html(recordFence(manyRows(62)));
    expect(out.match(/data-record-row/g)).toHaveLength(50);
    expect(out).toContain("Show 12 more");
    // They have no text of their own, so there is nothing to open.
    expect(out).not.toContain('aria-expanded="');
    expect(words(html(recordFence(manyRows(230))))).toContain("Invoices this quarter 200 of 230");
  });

  it("cuts a long cell only in a row that opens, and leaves no gap for an empty one", () => {
    const out = html(recordFence(TICKET_RECORDS));
    const rows = out.split("data-record-row").slice(1);
    expect(rows[0]).toContain("line-clamp-3");
    expect(rows[0]).toContain('aria-expanded="false"');
    expect(rows[1]).not.toContain("line-clamp-3");
    expect(rows[1]).not.toContain('aria-expanded="');
    expect(rows[1]).toMatch(/class="[^"]*\bhidden\b[^"]*"><span class="block"><span[^>]*>Assignee/);
    // A line break in a cell is a space.
    expect(words(rows[2]!)).toContain("Acme Studio");
  });

  it("keeps a record's place while the answer still writes it", () => {
    const half = `Dana replied:\n\n${recordFence(emailRecord()).slice(0, 200)}`;
    const tree = (coming: boolean) => renderToStaticMarkup(createElement(RecordComingContext, { value: coming }, markdownElement(half, parts)));
    expect(tree(true)).toContain('data-plugin-record="coming"');
    expect(tree(true)).not.toContain("<pre");
    // It ended there: what was written stays to be read.
    expect(tree(false)).toContain("<pre");
  });

  it("shows no Save or Make a task without actions (outside a workspace)", () => {
    const out = html(recordFence(DEAL_RECORD), null);
    expect(out).toContain('data-plugin-record="one"');
    expect(out).not.toContain("Save to Files");
    expect(out).toContain("Open in CRM");
  });

  it("keeps blocks that aren't records, and other languages, as code", () => {
    const out = html(`${INVALID_BLOCKS.notJson}\n\n${INVALID_BLOCKS.noPlugin}\n\n\`\`\`json\n${JSON.stringify(DEAL_RECORD)}\n\`\`\``);
    expect(out).not.toContain("data-plugin-record");
    expect(out.match(/<pre/g)).toHaveLength(3);
  });

  it("never draws HTML from the record", () => {
    const out = html(recordFence({ source: { plugin: "Mail" }, title: "<script>alert(1)</script>", meta: "<img src=x onerror=alert(1)>", body: "<b>bold</b> **real bold**" }));
    expect(out).not.toContain("<script>");
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;script&gt;");
  });
});

describe("the columns of a table", () => {
  it.each([
    ["the subject before a number and a person", RFI_RECORDS, "Subject"],
    ["a customer before an invoice's number", manyRows(3), "Customer"],
    ["the first of many columns", CAMPAIGN_RECORDS, "Campaign"],
    ["a name before a whole text, and before a later name", TICKET_RECORDS, "Customer"],
    ["a name before an address", { source: { plugin: "CRM" }, title: "Contacts", columns: ["Name", "Email"], rows: [{ cells: ["Sam Taylor", "sam@acme.example"] }] }, "Name"],
    ["the first when nothing is a name", { source: { plugin: "DB" }, title: "Counts", columns: ["Team", "Tasks"], rows: [{ cells: ["Marketing", "12"] }] }, "Team"],
  ])("a row is known by %s", (_, value, column) => {
    const set = setOf(value);
    expect(set.columns[nameColumn(set)]).toBe(column);
  });

  it("gives the longest column the room, and needs more room for more columns", () => {
    expect(tableColumns(setOf(TICKET_RECORDS)).template.split(" ").indexOf("minmax(9rem,1fr)")).toBe(2);
    // In a chat of 360, three short columns stand beside each other and four don't. Eight do in a wide chat.
    expect(tableColumns(setOf(manyRows(3))).width * 16).toBeLessThan(320);
    expect(tableColumns(setOf(RFI_RECORDS)).width * 16).toBeGreaterThan(358);
    expect(tableColumns(setOf(CAMPAIGN_RECORDS)).width * 16).toBeLessThan(716);
  });
});
