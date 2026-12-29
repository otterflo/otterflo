import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Part } from "@/features/chats/waiting-card";
import type { Approval } from "@/features/chats/run-types";
import { EMAIL_CARD } from "@/features/plugins/__tests__/fixtures";
import type { EmailPreview, PluginApproval } from "@/features/plugins/types";
import { AsCardPage, ChangedCardContext } from "../card-page";
import { changedWords, followed, sameAsBefore } from "../changed-card";
import { OpenItemClock } from "../open-item";
import { answersUnread, READ_FIRST_MS } from "../rows";

/* A card its agent changed while a person had it open: the new one takes its place and says what changed. */

const OLD = EMAIL_CARD as PluginApproval;
const mail = OLD.preview as EmailPreview;
const changed = (patch: Partial<EmailPreview>): PluginApproval => ({ ...OLD, items: 1, preview: { ...mail, ...patch } });
const card = (patch: Partial<Approval>): Approval => ({ id: "ap-1", status: "canceled", plugin: { ...OLD, replacedBy: "ap-2" }, ...patch }) as Approval;

describe("the card that took its place", () => {
  it("is followed only from one that waited while it was open", () => {
    expect(followed(card({}), true)).toBe("ap-2");
    expect(followed(card({}), false)).toBeNull();
    expect(followed(card({ status: "pending" }), true)).toBeNull();
    expect(followed(card({ plugin: OLD }), true)).toBeNull();
    expect(followed(null, true)).toBeNull();
  });

  it("isn't answered by the key that was meant for the old one", () => {
    const clock = new OpenItemClock();
    const press = (at: number) => ({ key: "Enter", code: "Enter", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, timeStamp: at });
    clock.ask("approval:ap-1", 1_000, true);
    clock.show("approval:ap-1", 1_010);
    expect(answersUnread(press(9_000), clock.since(9_000), "mac")).toBe(false);
    clock.ask("approval:ap-2", 9_000, false);
    expect(answersUnread(press(9_010), clock.since(9_010), "mac")).toBe(true);
    clock.show("approval:ap-2", 9_050);
    expect(answersUnread(press(9_100), clock.since(9_100), "mac")).toBe(true);
    expect(answersUnread(press(9_050 + READ_FIRST_MS), clock.since(9_050 + READ_FIRST_MS), "mac")).toBe(false);
  });
});

describe("what changed", () => {
  it("is named, whom it goes to first", () => {
    const before = changed({});
    expect(changedWords(before, changed({ bcc: ["casey@acme.example"], body: "Something else." }))).toBe("Changed just now: who gets it and the text");
    expect(changedWords(before, changed({ subject: "Another subject" }))).toBe("Changed just now: the subject");
    expect(changedWords(before, { ...before, account: { ...before.account, id: "another" } })).toBe("Changed just now: the account");
  });

  it("isn't named where part of it could go unsaid", () => {
    const before = changed({});
    expect(changedWords(before, { ...changed({ subject: "Another subject" }), items: 3 })).toBe("Changed just now");
    expect(changedWords(before, changed({ subject: "Another subject", html: true }))).toBe("Changed just now");
    expect(changedWords(before, before)).toBe("Changed just now");
  });

  it("has a bar beside it, and what stayed has none", () => {
    const same = sameAsBefore(changed({ body: "Hi Sam,\n\nThe export is ready." }));
    const draw = (text: string) =>
      renderToStaticMarkup(
        createElement(ChangedCardContext.Provider, { value: { label: "Changed just now: the text", same } }, createElement(AsCardPage, { approval: card({}), agentName: "Otterflo", children: createElement(Part, { part: { key: text, kind: "passage", label: text, text }, children: text }) })),
      );
    expect(draw("The export is ready.")).not.toContain('data-slot="changed-bar"');
    expect(draw("The export is ready on Friday.")).toContain('data-slot="changed-bar"');
  });
});
