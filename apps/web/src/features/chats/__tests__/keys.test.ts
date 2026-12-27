import { describe, expect, it } from "vitest";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { approvalKeyDecision, cardsStanding, composerKeyAction, mayAnswerCard, READ_FIRST_MS, STOP_SHORTCUT, UPLOAD_SHORTCUT } from "../keys";

type Key = Partial<Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "repeat" | "keyCode">> & { key: string; code?: string; isComposing?: boolean };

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

describe("a card that waits while a message is being written", () => {
  const keys = {
    mac: { yes: press({ key: "Enter", metaKey: true }), always: press({ key: "Enter", metaKey: true, altKey: true }), no: press({ key: "Backspace", metaKey: true }) },
    other: { yes: press({ key: "Enter", ctrlKey: true }), always: press({ key: "Enter", ctrlKey: true, altKey: true }), no: press({ key: "Backspace", ctrlKey: true }) },
  };

  it("is never answered with words in the message box, on Mac or elsewhere", () => {
    for (const platform of ["mac", "other"] as const) {
      for (const fieldText of ["Say sorry first, then what we fixed", " "]) {
        const box = { inApprovalCard: false, fieldText, platform };
        for (const key of Object.values(keys[platform])) expect(approvalKeyDecision(key, box)).toBeNull();
      }
    }
  });

  it("still takes the keys from an empty message box", () => {
    for (const platform of ["mac", "other"] as const) {
      const box = { inApprovalCard: false, fieldText: "", platform, writing: false };
      expect(approvalKeyDecision(keys[platform].yes, box)).toBe("allow_once");
      expect(approvalKeyDecision(keys[platform].always, box)).toBe("always_allow");
      expect(approvalKeyDecision(keys[platform].no, box)).toBe("deny");
    }
  });

  it("isn't answered while the box holds a message or sends one, wherever the focus is", () => {
    // Sent with ⌘↵, the box is empty and a second press lands here; or the focus is on the mic, or on Send.
    expect(approvalKeyDecision(keys.mac.yes, { ...outside, fieldText: "", writing: true })).toBeNull();
    expect(approvalKeyDecision(keys.mac.yes, { ...outside, writing: true })).toBeNull();
    expect(approvalKeyDecision(keys.mac.always, { ...outside, writing: true })).toBeNull();
    expect(approvalKeyDecision(keys.mac.no, { ...outside, writing: true })).toBeNull();
  });

  it("is answered only from inside it when it sends, posts or changes something in an app", () => {
    for (const platform of ["mac", "other"] as const) {
      for (const fieldText of [null, "", "Say sorry first"]) {
        const context = { inApprovalCard: false, fieldText, platform, ownKeysOnly: true };
        for (const key of Object.values(keys[platform])) expect(approvalKeyDecision(key, context)).toBeNull();
      }
    }
  });
});

describe("a key that wasn't pressed for the card", () => {
  const yes = { key: "Enter", metaKey: true };
  const every: Key[] = [yes, { ...yes, altKey: true }, { key: "Backspace", metaKey: true }];

  it("is one held down: the first press was for something else", () => {
    for (const key of every) expect(approvalKeyDecision(press({ ...key, repeat: true }), outside)).toBeNull();
    expect(approvalKeyDecision(press({ key: "Enter", ctrlKey: true, repeat: true }), { ...outside, platform: "other" })).toBeNull();
  });

  it("is one that ends a word in an input method, which Safari sends without isComposing", () => {
    for (const key of every) expect(approvalKeyDecision(press({ ...key, keyCode: 229 }), outside)).toBeNull();
    // Nor does it send half a message.
    expect(composerKeyAction(press({ key: "Enter", keyCode: 229 }), { mentionOpen: false, hasText: true })).toBeNull();
    expect(composerKeyAction(press({ ...yes, keyCode: 229 }), { mentionOpen: false, hasText: true, platform: "mac" })).toBeNull();
    expect(composerKeyAction(press({ key: "Enter", keyCode: 13 }), { mentionOpen: false, hasText: true })).toBe("send");
  });

  it("comes before anyone could have read the card, or right after a message left the box", () => {
    for (const key of every) {
      for (const waitedMs of [0, 300, READ_FIRST_MS - 1]) expect(approvalKeyDecision(press(key), { ...outside, waitedMs })).toBeNull();
    }
    expect(approvalKeyDecision(press(yes), { ...outside, waitedMs: READ_FIRST_MS })).toBe("allow_once");
    expect(approvalKeyDecision(press({ key: "Backspace", metaKey: true }), { ...outside, waitedMs: READ_FIRST_MS })).toBe("deny");
  });

  it("is the second of a double press, with another card waiting behind the one it answered", () => {
    // Both on screen for four seconds: ⌘↵ answers the newer one, and the older one is next.
    const both = cardsStanding({ ids: "", since: 0 }, "older newer", 1_000);
    expect(cardsStanding(both, "older newer", 5_000)).toEqual({ ids: "older newer", since: 1_000 });
    expect(approvalKeyDecision(press(yes), { ...outside, waitedMs: 5_000 - both.since })).toBe("allow_once");
    const one = cardsStanding(both, "older", 5_100);
    for (const key of every) expect(approvalKeyDecision(press(key), { ...outside, waitedMs: 5_250 - one.since })).toBeNull();
    expect(approvalKeyDecision(press(yes), { ...outside, waitedMs: 5_100 + READ_FIRST_MS - one.since })).toBe("allow_once");
  });

  it("comes from a dialog or a menu, a field of its own, or a link", () => {
    /** An element as the rule reads it: its tag, what is around it, and its attributes. */
    const element = (tagName: string, { inside = [], attributes = [] }: { inside?: string[]; attributes?: string[] } = {}) =>
      ({
        tagName,
        type: "text",
        isContentEditable: false,
        closest: (selector: string) => (inside.includes(selector) ? {} : null),
        hasAttribute: (name: string) => attributes.includes(name),
      }) as unknown as Element;
    const search = element("INPUT");
    const chat = { contains: (node: unknown) => node !== search } as unknown as Element;

    expect(mayAnswerCard(element("TEXTAREA", { attributes: ["data-message-box"] }), chat)).toBe(true);
    expect(mayAnswerCard(element("SECTION"), chat)).toBe(true);
    expect(mayAnswerCard(element("BUTTON"), chat)).toBe(true);
    // React passes on keys from a dialog the chat opened, though it is drawn outside the chat.
    expect(mayAnswerCard(search, chat)).toBe(false);
    // The chat's name while it is being changed.
    expect(mayAnswerCard(element("INPUT"), chat)).toBe(false);
    // ⌘↵ on a link opens it in a new tab.
    expect(mayAnswerCard(element("A", { inside: ["a[href]"] }), chat)).toBe(false);
  });
});

describe("composer keys", () => {
  it("sends on ⌘↵ as on ↵ while there are words, so a message never answers the card above it", () => {
    const words = { mentionOpen: false, hasText: true };
    expect(composerKeyAction(press({ key: "Enter", metaKey: true }), { ...words, platform: "mac" })).toBe("send");
    expect(composerKeyAction(press({ key: "Enter", ctrlKey: true }), { ...words, platform: "other" })).toBe("send");
    // While an agent works too: ⌥↵ stays the one that queues.
    expect(composerKeyAction(press({ key: "Enter", metaKey: true }), { ...words, running: true, platform: "mac" })).toBe("send");
    // ⌥⌘↵ is Always allow's: nothing to send, and nothing to answer (above).
    expect(composerKeyAction(press({ key: "Enter", metaKey: true, altKey: true }), { ...words, running: true, platform: "mac" })).toBeNull();
    expect(composerKeyAction(press({ key: "Enter", metaKey: true, isComposing: true }), { ...words, platform: "mac" })).toBeNull();
    // With the @ list open it adds the file, as ↵ does.
    expect(composerKeyAction(press({ key: "Enter", metaKey: true }), { mentionOpen: true, hasText: true, platform: "mac" })).toBe("mention-pick");
  });

  it("leaves ⌘↵ in an empty box to the card that waits", () => {
    expect(composerKeyAction(press({ key: "Enter", metaKey: true }), { mentionOpen: false, hasText: false, platform: "mac" })).toBeNull();
    expect(composerKeyAction(press({ key: "Enter", ctrlKey: true }), { mentionOpen: false, hasText: false, platform: "other" })).toBeNull();
  });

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
