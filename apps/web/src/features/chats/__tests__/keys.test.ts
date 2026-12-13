import { describe, expect, it } from "vitest";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { approvalKeyDecision, composerKeyAction, STOP_SHORTCUT, UPLOAD_SHORTCUT } from "../keys";

type Key = Partial<Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey">> & { key: string; code?: string; isComposing?: boolean };

const press = ({ key, code, ...mods }: Key) => ({
  key,
  code: code ?? (key === "Enter" ? "Enter" : key === "Backspace" ? "Backspace" : key === "." ? "Period" : ""),
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

const outside = { inApprovalCard: false, fieldText: null, platform: "mac" as const };

describe("approval keys from the chat panel", () => {
  it("answers ⌘↵ with Allow once and ⌥⌘↵ with Always allow", () => {
    expect(approvalKeyDecision(press({ key: "Enter", metaKey: true }), outside)).toBe("allow_once");
    expect(approvalKeyDecision(press({ key: "Enter", metaKey: true, altKey: true }), outside)).toBe("always_allow");
  });

  it("denies with ⌘⌫ only when there is no text to delete", () => {
    expect(approvalKeyDecision(press({ key: "Backspace", metaKey: true }), outside)).toBe("deny");
    expect(approvalKeyDecision(press({ key: "Backspace", metaKey: true }), { ...outside, fieldText: "" })).toBe("deny");
    expect(approvalKeyDecision(press({ key: "Backspace", metaKey: true }), { ...outside, fieldText: "draft" })).toBeNull();
  });

  it("takes no Allow key for an input that was cut short, but still denies", () => {
    const cut = { ...outside, allowable: false };
    expect(approvalKeyDecision(press({ key: "Enter", metaKey: true }), cut)).toBeNull();
    expect(approvalKeyDecision(press({ key: "Enter", metaKey: true, altKey: true }), cut)).toBeNull();
    expect(approvalKeyDecision(press({ key: "Backspace", metaKey: true }), cut)).toBe("deny");
  });

  it("leaves keys inside the card to the card's own buttons", () => {
    expect(approvalKeyDecision(press({ key: "Enter", metaKey: true }), { ...outside, inApprovalCard: true })).toBeNull();
  });

  it("ignores plain Enter, other modifiers and keys typed in an IME", () => {
    expect(approvalKeyDecision(press({ key: "Enter" }), outside)).toBeNull();
    expect(approvalKeyDecision(press({ key: "Enter", ctrlKey: true }), outside)).toBeNull();
    expect(approvalKeyDecision(press({ key: "Enter", metaKey: true, isComposing: true }), outside)).toBeNull();
  });

  it("uses Ctrl on Windows and Linux", () => {
    const other = { ...outside, platform: "other" as const };
    expect(approvalKeyDecision(press({ key: "Enter", ctrlKey: true }), other)).toBe("allow_once");
    expect(approvalKeyDecision(press({ key: "Enter", ctrlKey: true, altKey: true }), other)).toBe("always_allow");
    expect(approvalKeyDecision(press({ key: "Enter", metaKey: true }), other)).toBeNull();
  });
});

describe("composer keys", () => {
  it("sends on ↵ and leaves ⇧↵ to add a line", () => {
    expect(composerKeyAction(press({ key: "Enter" }), { mentionOpen: false })).toBe("send");
    expect(composerKeyAction(press({ key: "Enter", shiftKey: true }), { mentionOpen: false })).toBeNull();
    expect(composerKeyAction(press({ key: "Enter", isComposing: true }), { mentionOpen: false })).toBeNull();
    // ⌥↵ queues a follow-up only while an agent works (./run-messages.ts); otherwise the field keeps it.
    expect(composerKeyAction(press({ key: "Enter", altKey: true }), { mentionOpen: false, running: true })).toBe("queue");
    expect(composerKeyAction(press({ key: "Enter", altKey: true }), { mentionOpen: false })).toBeNull();
    expect(composerKeyAction(press({ key: "Enter", altKey: true, shiftKey: true }), { mentionOpen: false, running: true })).toBeNull();
  });

  it("steers the @ list while it is open", () => {
    const open = { mentionOpen: true };
    expect(composerKeyAction(press({ key: "ArrowDown" }), open)).toBe("mention-next");
    expect(composerKeyAction(press({ key: "ArrowUp" }), open)).toBe("mention-previous");
    expect(composerKeyAction(press({ key: "Enter" }), open)).toBe("mention-pick");
    expect(composerKeyAction(press({ key: "Tab" }), open)).toBe("mention-pick");
    expect(composerKeyAction(press({ key: "Escape" }), open)).toBe("mention-close");
    expect(composerKeyAction(press({ key: "ArrowDown" }), { mentionOpen: false })).toBeNull();
  });

  it("opens the file picker on ⌘U (Ctrl U elsewhere), the + menu's Upload files", () => {
    expect(UPLOAD_SHORTCUT).toBe("mod+u");
    expect(composerKeyAction(press({ key: "u", code: "KeyU", metaKey: true }), { mentionOpen: false, platform: "mac" })).toBe("upload");
    expect(composerKeyAction(press({ key: "u", code: "KeyU", ctrlKey: true }), { mentionOpen: false, platform: "other" })).toBe("upload");
    // A plain u is typing; ⌥⌘U and ⇧⌘U are someone else's.
    expect(composerKeyAction(press({ key: "u", code: "KeyU" }), { mentionOpen: false, platform: "mac" })).toBeNull();
    expect(composerKeyAction(press({ key: "u", code: "KeyU", metaKey: true, shiftKey: true }), { mentionOpen: false, platform: "mac" })).toBeNull();
  });
});

describe("Stop", () => {
  it("is ⌘. on Mac and Ctrl . elsewhere", () => {
    expect(matchesShortcut(press({ key: ".", metaKey: true }), STOP_SHORTCUT, "mac")).toBe(true);
    expect(matchesShortcut(press({ key: ".", ctrlKey: true }), STOP_SHORTCUT, "other")).toBe(true);
    expect(matchesShortcut(press({ key: "." }), STOP_SHORTCUT, "mac")).toBe(false);
  });
});
