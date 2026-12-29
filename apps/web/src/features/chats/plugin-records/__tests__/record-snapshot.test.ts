import { describe, expect, it } from "vitest";
import { parseDelimited } from "@/features/files/delimited";
import { DEAL_RECORD, emailRecord, RFI_RECORDS } from "../fixtures";
import { parseRecord, type RecordSet, type SingleRecord } from "../record-parse";
import { dateWords, escapeInline, fileName, recordMarkdown, recordsCsv, recordTask, rowTask, safeCell } from "../record-snapshot";

/* What Save writes: a record's Markdown page, a set's CSV sheet, task drafts and file names. */

const SAVED = new Date("2026-12-14T12:00:00Z");
const one = (value: unknown) => parseRecord(JSON.stringify(value)) as SingleRecord;

describe("a record's page", () => {
  it("has the title, the source line, the facts, the body and the attachments", () => {
    const page = recordMarkdown(one(emailRecord(new Date("2026-12-14T12:00:00Z"))), SAVED);
    const lines = page.split("\n");
    expect(lines[0]).toBe("# Renewal terms for next year");
    expect(lines[2]).toMatch(/^From \*\*Mail\*\* · sam@acme\.example · \[Open in Mail\]\(https:\/\/mail\.acme\.example\/messages\/4821\) · saved from a chat Dec 14, 2026/);
    expect(page).toContain("- Dana Brooks");
    expect(page).toContain("- **Date:** Dec 14, 2026");
    expect(page).toContain("To Sam Taylor · Cc Alex Morgan");
    expect(page).toContain("Hi Sam, we're happy to renew");
    expect(page).toContain("## Attachments\n- [Order form 2027.pdf](https://mail.acme.example/messages/4821/attachments/1) · 220 KB");
    expect(page.endsWith("\n")).toBe(true);
  });

  it("lists a deal's fields and amount, and quotes the agent's note", () => {
    const page = recordMarkdown(one(DEAL_RECORD), SAVED);
    expect(page).toContain("- **Amount:** $48,000");
    expect(page).toContain("- **Stage:** Negotiation");
    expect(page).toContain("- **Billing:** Monthly → Annual");
    expect(page).toContain("> The seats and billing change");
  });

  it("escapes the plugin's text so it can't become links or headings", () => {
    const page = recordMarkdown(one({ source: { plugin: "CRM" }, title: "# [Click](https://evil.example) *now*", fields: [{ label: "Note", value: "<img src=x> | a" }] }), SAVED);
    expect(page.split("\n")[0]).toBe("# \\# \\[Click\\](https://evil.example) \\*now\\*");
    expect(page).toContain("- **Note:** \\<img src=x\\> \\| a");
    expect(escapeInline("a\nb  c")).toBe("a b c");
  });

  it("writes a day without a time", () => {
    expect(dateWords("2026-12-14")).toBe("Dec 14, 2026");
    expect(dateWords("Thu 10:00")).toBe("Thu 10:00");
  });

  it("encodes parentheses in links", () => {
    const page = recordMarkdown(one({ source: { plugin: "Wiki", url: "https://acme.example/page_(draft)" }, title: "Page" }), SAVED);
    expect(page).toContain("(https://acme.example/page_%28draft%29)");
  });
});

describe("a set's table", () => {
  it("is CSV with the columns, then Details and Link", () => {
    const csv = recordsCsv(parseRecord(JSON.stringify(RFI_RECORDS)) as RecordSet);
    const rows = parseDelimited(csv.trimEnd());
    expect(rows[0]).toEqual(["RFI", "Subject", "Ball in court", "Due", "Details", "Link"]);
    expect(rows).toHaveLength(6);
    expect(rows[1]!.slice(0, 4)).toEqual(["#142", "Ceiling height at the level 3 corridor", "Architect", "Overdue"]);
    expect(rows[1]![5]).toBe("https://projects.acme.example/hq-fit-out/rfis/142");
  });

  it("leaves out Details and Link when no row has them, and keeps cells from reading as formulas", () => {
    const csv = recordsCsv(parseRecord(JSON.stringify({ source: { plugin: "DB" }, title: "T", columns: ["A", "B"], rows: [{ cells: ["=HYPERLINK(1)", "-5"] }, { cells: ["@x", "-x"] }] })) as RecordSet);
    expect(parseDelimited(csv.trimEnd())).toEqual([
      ["A", "B"],
      ["'=HYPERLINK(1)", "-5"],
      ["'@x", "'-x"],
    ]);
    expect(safeCell("+1")).toBe("'+1");
    expect(safeCell("Plain")).toBe("Plain");
  });
});

describe("task drafts", () => {
  it("makes a record's task from its title and page", () => {
    const draft = recordTask(one(DEAL_RECORD), SAVED);
    expect(draft.title).toBe("Acme · 2027 renewal");
    expect(draft.description.startsWith("From **CRM**")).toBe(true);
    expect(draft.description).toContain("- **Stage:** Negotiation");
  });

  it("makes a row's task from its first two cells, every cell, its text and link", () => {
    const set = parseRecord(JSON.stringify(RFI_RECORDS)) as RecordSet;
    const draft = rowTask(set, set.rows[0]!, SAVED);
    expect(draft.title).toBe("#142 Ceiling height at the level 3 corridor");
    expect(draft.description).toContain("- **Ball in court:** Architect");
    expect(draft.description).toContain("Can the ceiling drop");
    expect(draft.description).toContain("[Open in Projects](https://projects.acme.example/hq-fit-out/rfis/142)");
  });
});

describe("file names", () => {
  it.each([
    ["Renewal terms for next year", "md", "renewal-terms-for-next-year.md"],
    ["Acme · 2027 renewal", "md", "acme-2027-renewal.md"],
    ["Open RFIs", "csv", "open-rfis.csv"],
    ["Café déjà vu", "md", "cafe-deja-vu.md"],
    ["!!!", "md", "record.md"],
    ["../../etc/passwd", "md", "etc-passwd.md"],
  ] as const)("%s → %s", (title, extension, name) => {
    expect(fileName(title, extension)).toBe(name);
  });

  it("cuts long titles at a word", () => {
    const name = fileName("A very long title that keeps going well past the sixty characters a file name gets", "md");
    expect(name.length).toBeLessThanOrEqual(63);
    expect(name).toMatch(/^a-very-long-title[a-z-]*[a-z]\.md$/);
  });
});
