import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { markdownComponents, markdownElement } from "@/lib/markdown/renderer";
import { DEAL_RECORD, emailRecord, INVALID_BLOCKS, recordFence, RFI_RECORDS } from "../fixtures";
import { RecordActionsContext, type RecordActions } from "../record-actions";
import { withRecordParts } from "../record-parts";

/*
 * Record blocks in an answer, as they render (server-side, no browser): a ```record block is a
 * card, open, with its parts; any other block, and a block that isn't a record, stays code.
 */

const parts = withRecordParts()(markdownComponents({ policy: { origins: [] }, base: "http://localhost", reading: true }));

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

describe("record blocks in an answer", () => {
  it("draws an email open, with its strip, body, attachment and actions", () => {
    const out = html(`Dana replied:\n\n${recordFence(emailRecord())}`);
    expect(out).toContain('data-plugin-record="one"');
    expect(out).toContain("From Mail");
    expect(out).toContain("sam@acme.example");
    expect(out).toContain("Not saved");
    expect(out).toContain('aria-expanded="true"');
    expect(out).toContain("To Sam Taylor · Cc Alex Morgan");
    expect(out).toContain("Order form 2027.pdf");
    expect(out).toContain("Save to Files");
    expect(out).toContain("Make a task");
    expect(out).toContain('href="https://mail.acme.example/messages/4821" target="_blank" rel="noopener noreferrer"');
    expect(out).not.toContain("<pre");
  });

  it("draws a deal's fields with their tones", () => {
    const out = html(recordFence(DEAL_RECORD));
    expect(out).toContain("$48,000");
    expect(out).toMatch(/<dd class="[^"]*text-warning[^"]*">Negotiation<\/dd>/);
  });

  it("draws many records as one table with a footer", () => {
    const out = html(recordFence(RFI_RECORDS));
    expect(out).toContain('data-plugin-record="many"');
    expect(out).toContain("Ball in court");
    expect(out).toContain("Fire-rated door hardware substitution");
    expect(out).toContain("Save as table");
    expect(out).toContain("Make tasks");
    expect(out).toContain("5 open RFIs · click one for its full text");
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
