import { describe, expect, it } from "vitest";
import { descriptionOf, fieldLine, hasField, headLineCount, setFieldLine, splitTaskText, withDescription } from "../task-text";

const FILE = `---
id: MKT-12
title: Draft launch emails
status: in_progress
labels: [email]
---

Write three emails for the spring launch.

- [ ] Reminder email
`;

describe("splitting a task file", () => {
  it("keeps the front matter byte for byte and the rest after it", () => {
    const { head, body } = splitTaskText(FILE);
    expect(head).toBe("---\nid: MKT-12\ntitle: Draft launch emails\nstatus: in_progress\nlabels: [email]\n---\n");
    expect(head + body).toBe(FILE);
    expect(descriptionOf(body)).toBe("Write three emails for the spring launch.\n\n- [ ] Reminder email");
  });

  it("forgives a missing closing ---: the front matter ends at the first blank line", () => {
    const text = "---\nid: MKT-1\ntitle: Fix: login\n\nThe body.\n";
    expect(splitTaskText(text)).toEqual({ head: "---\nid: MKT-1\ntitle: Fix: login\n", body: "\nThe body.\n" });
  });

  it("forgives a missing opening --- when the lines have an id and a title or status", () => {
    const text = "id: MKT-1\nstatus: todo\n\nThe body.";
    expect(splitTaskText(text).head).toBe("id: MKT-1\nstatus: todo\n");
    // Without an id, it's just text.
    expect(splitTaskText("title: Notes\nstatus: todo\n\nx").head).toBe("");
    expect(splitTaskText("Just some notes.\n").head).toBe("");
    expect(splitTaskText("").head).toBe("");
  });

  it("keeps Windows line endings and a byte order mark", () => {
    const text = "﻿---\r\nid: MKT-1\r\n---\r\nBody\r\n";
    const { head, body } = splitTaskText(text);
    expect(head).toBe("﻿---\r\nid: MKT-1\r\n---\r\n");
    expect(body).toBe("Body\r\n");
  });
});

describe("a new description", () => {
  it("gives back the same bytes when nothing changed", () => {
    expect(withDescription(FILE, "Write three emails for the spring launch.\n\n- [ ] Reminder email")).toBe(FILE);
    // An editor that ends its Markdown with a newline changes nothing either.
    expect(withDescription(FILE, "Write three emails for the spring launch.\n\n- [ ] Reminder email\n")).toBe(FILE);
  });

  it("keeps the front matter and the space around the description", () => {
    const next = withDescription(FILE, "Write two emails.");
    expect(next).toBe("---\nid: MKT-12\ntitle: Draft launch emails\nstatus: in_progress\nlabels: [email]\n---\n\nWrite two emails.\n");
  });

  it("adds one blank line after the front matter for a first description, and clears to the front matter", () => {
    const bare = "---\nid: MKT-1\n---\n";
    expect(withDescription(bare, "Hello")).toBe("---\nid: MKT-1\n---\n\nHello\n");
    expect(withDescription("---\nid: MKT-1\n---", "Hello")).toBe("---\nid: MKT-1\n---\n\nHello\n");
    expect(withDescription(FILE, "")).toBe(splitTaskText(FILE).head);
    expect(withDescription("", "Hello")).toBe("Hello\n");
  });

  it("keeps a broken front matter exactly as it is", () => {
    const broken = "---\nid: MKT-1\nstatus: doing!\ntitle: Fix: login\n---\nOld\n";
    expect(withDescription(broken, "New")).toBe("---\nid: MKT-1\nstatus: doing!\ntitle: Fix: login\n---\nNew\n");
  });
});

describe("front matter lines", () => {
  it("finds a key's line and counts the front matter's lines", () => {
    expect(fieldLine(FILE, "status")).toBe(3);
    expect(fieldLine(FILE, "STATUS")).toBe(3);
    expect(fieldLine(FILE, "due")).toBe(-1);
    expect(hasField(FILE, "labels")).toBe(true);
    expect(headLineCount(FILE)).toBe(6);
  });

  it("puts a valid status in place of a broken one, keeping the rest", () => {
    const broken = "---\nid: MKT-1\n  status:  doing!  # oops\ntitle: x\n---\nBody\n";
    expect(setFieldLine(broken, "status", "in_progress")).toBe("---\nid: MKT-1\n  status: in_progress\ntitle: x\n---\nBody\n");
    expect(setFieldLine("---\r\nstatus: x\r\n---\r\n", "status", "todo")).toBe("---\r\nstatus: todo\r\n---\r\n");
  });

  it("adds a missing line before the closing ---, and leaves files without front matter alone", () => {
    expect(setFieldLine("---\nid: MKT-1\n---\nBody", "status", "todo")).toBe("---\nid: MKT-1\nstatus: todo\n---\nBody");
    expect(setFieldLine("---\nid: MKT-1\n\nBody", "status", "todo")).toBe("---\nid: MKT-1\nstatus: todo\n\nBody");
    expect(setFieldLine("Just notes", "status", "todo")).toBe("Just notes");
  });
});
