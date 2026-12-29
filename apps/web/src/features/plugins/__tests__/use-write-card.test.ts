import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ALEX, appAt, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { parseApproval } from "@/features/chats/run-types";
import { ApprovalPageCard } from "@/features/inbox/approval-view";
import { emptyTree } from "@/lib/tree/tree-state";
import { PluginApprovalCard } from "../approval-card";
import { editedInputs, withoutAddress, withText, type CardEdits } from "../format";
import type { PluginApproval } from "../types";
import { callsOf, withEdits } from "../use-write-card";
import { EMAIL_CARD, FORWARD_CARD, POST_CARD, REPLY_CARD } from "./fixtures";

/*
 * What stands on a card is what goes out: every value of the calls is on it, in a chat and on a page of
 * its own, and what the person changed reads there as the server gets it.
 */

vi.stubGlobal("localStorage", memoryStorage());
vi.mock("@/lib/storage/workspace-storage", async (original) => ({ ...(await original<typeof import("@/lib/storage/workspace-storage")>()), useTreeState: () => emptyTree }));

type Input = Record<string, unknown>;
const email = (...inputs: Input[]): PluginApproval => ({ ...EMAIL_CARD, items: inputs.length, inputs, notes: [], preview: { ...EMAIL_CARD.preview, paths: { ...(EMAIL_CARD.preview as { paths: object }).paths, html: "html", attachments: "attachments" } } as PluginApproval["preview"] });
const one = { to: ["riley@globex.example"], subject: "Your export", text: "It is fixed." };
const MESSAGE: PluginApproval = { ...POST_CARD, api: { sku: "sample-chat.send", title: "Send" }, inputs: [{ channel: "#support", text: "The export works again." }], preview: { kind: "message", to: "#support", text: "The export works again.", media: [], paths: { to: "channel", text: "text" } } as PluginApproval["preview"], notes: [] };

const CARDS: Record<string, PluginApproval> = {
  "an email to one": email(one),
  "an email to one, with a copy to others": email({ ...one, cc: ["casey@globex.example"], bcc: ["sam@acme.example"] }),
  "an email to one, with a hidden copy": email({ ...one, bcc: ["sam@acme.example"] }),
  "an email to several": email({ ...one, to: ["riley@globex.example", "Casey Reed <casey@globex.example>"] }),
  "a batch of emails": EMAIL_CARD,
  "a batch, each with a copy": email({ ...one, cc: ["sam@acme.example"] }, { ...one, to: ["casey@globex.example"], cc: ["sam@acme.example"] }),
  "an email in HTML": email({ ...one, html: "<p>It is fixed.</p>" }),
  "an email with a file and a field of its own": email({ ...one, replyTo: "help@acme.example", attachments: [{ filename: "export.csv", contentBase64: btoa("a,b") }] }),
  "a reply": REPLY_CARD,
  "a reply with a copy": { ...REPLY_CARD, inputs: [{ ...REPLY_CARD.inputs![0], cc: ["casey@globex.example"] }] },
  "a reply to an address": { ...REPLY_CARD, inputs: [{ ...REPLY_CARD.inputs![0], to: ["casey@globex.example"] }] },
  "a forward": FORWARD_CARD,
  "a post": POST_CARD,
  "a message": MESSAGE,
  "any other change": { ...POST_CARD, inputs: [{ customer: "cus_81", amount: "$48.00", notify: "all" }], preview: { kind: "fields", rows: [] }, notes: [] } as PluginApproval,
};

const approval = (plugin: PluginApproval) =>
  parseApproval({
    id: "a1",
    runId: "run-1",
    tool: "run_plugin_api",
    title: "Send this?",
    details: "",
    input: {},
    requestedFor: { userId: ALEX, name: "Alex Morgan" },
    createdAt: "2026-12-28T10:00:00.000Z",
    status: "pending",
    run: { kind: "chat", chatId: "chat-1", taskId: null, agent: { id: "claude-code", name: "Claude Code" } },
    plugin,
  })!;

let app: Awaited<ReturnType<typeof appAt>>;
beforeEach(async () => {
  app = await appAt("/w/acme/inbox");
});

const words = (html: string) => html.replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
const inChat = (plugin: PluginApproval) => app.drawn(createElement(PluginApprovalCard, { approval: { ...approval(plugin), plugin }, agentName: "Claude Code", viewerId: ALEX, deciding: undefined, onDecide: () => undefined }));
const onPage = (plugin: PluginApproval) => app.drawn(createElement(ApprovalPageCard, { approval: approval(plugin), agent: null }));

/** Every value of a call, and the field it is in. */
const values = (value: unknown, field = ""): [string, string][] =>
  value && typeof value === "object" ? Object.entries(value).flatMap(([key, inner]) => values(inner, Array.isArray(value) ? field : key)) : [[field, String(value)]];
/** What a person reads in place of a value: a file by its size, a yes, the message a reply is about in words. */
const reads = (field: string, value: string): string | null => (field === "contentBase64" ? "3 B" : value === "true" ? "Yes" : field === "id" || field === "url" || field === "visibility" ? null : value);

describe("everything that goes out is on the card", () => {
  it.each(Object.entries(CARDS))("%s", (_, plugin) => {
    // One email of a batch is open at a time, so each is looked at as if it were alone.
    for (const [n, call] of plugin.inputs!.entries()) {
      const alone = { ...plugin, items: 1, inputs: [call] };
      const texts = [inChat(alone), onPage(alone)];
      for (const [field, value] of values(call)) {
        const read = field === "html" ? "Text version" : reads(field, value);
        for (const html of texts) if (read) for (const line of read.split("\n").filter(Boolean)) expect(words(html), `${n}: ${field}`).toContain(line);
      }
    }
    // Whom each goes to is on its tab.
    if (plugin.preview.kind === "email" && plugin.inputs!.length > 1) for (const call of plugin.inputs!) for (const html of [inChat(plugin), onPage(plugin)]) expect(words(html)).toContain((call as { to: string[] }).to[0]);
  });

  it("the page says whom an email goes to also when others get a copy", () => {
    const html = words(onPage(CARDS["an email to one, with a copy to others"]!));
    expect(html).toContain("To 3 people");
    expect(html).toContain("Toriley@globex.example");
  });

  it("says who sees whose address, the ones in Bcc too", () => {
    const says = (call: object) => words(onPage(email({ ...one, ...call })));
    expect(says({})).not.toContain("One email.");
    expect(says({ cc: ["casey@globex.example"] })).toContain("One email. They see each other’s addresses.");
    expect(says({ cc: ["casey@globex.example"], bcc: ["sam@acme.example"] })).toContain("One email. They see each other’s addresses, but not the ones in Bcc.");
    expect(says({ bcc: ["sam@acme.example"] })).toContain("One email. Nobody sees the addresses in Bcc.");
  });

  it("says so when an email has no text", () => {
    for (const draw of [inChat, onPage]) {
      expect(words(draw(email({ ...one, text: " " })))).toContain("No text");
      expect(words(draw(email(one)))).not.toContain("No text");
    }
  });
});

describe("what was changed is on the card as it goes out", () => {
  /** What the card shows of its calls after the edits, and what the calls it sends would show. */
  const both = (plugin: PluginApproval, edits: CardEdits) => {
    const sent = editedInputs(plugin, edits);
    const shown = callsOf(plugin).calls.map(({ preview }, n) => (sent[n] ? withEdits(preview, edits[n] ?? {}) : null));
    return { shown, goes: sent.map((call) => (call ? callsOf({ ...plugin, items: 1, inputs: [call] }).calls[0]!.preview : null)), sent };
  };
  const TYPED = { body: "Another text.\n\nBye", subject: "Another subject" };

  it.each(Object.entries(CARDS).filter(([, { preview }]) => preview.kind === "email"))("the words of %s", (_, plugin) => {
    const typed = plugin.inputs![0]!.subject === undefined ? { body: TYPED.body } : TYPED;
    const { shown, goes } = both(plugin, withText(plugin, [], 0, typed));
    expect(shown).toEqual(goes);
  });

  it.each([["a post", CARDS["a post"]!], ["a message", MESSAGE]])("the words of %s", (_, plugin) => {
    const { shown, goes, sent } = both(plugin, withText(plugin, [], 0, { text: "Another text" }));
    expect(shown).toEqual(goes);
    expect(JSON.stringify(sent)).toContain("Another text");
  });

  it("who was taken out, however the address is written", () => {
    const plugin = email({ ...one, to: ["Riley@Globex.example", "Casey Reed <casey@globex.example>", { email: "sam@acme.example", name: "Sam Taylor" }], cc: ["riley@globex.example"] });
    for (const address of ["riley@globex.example", "Casey Reed <casey@globex.example>", "Sam Taylor <sam@acme.example>"]) {
      const { shown, goes, sent } = both(plugin, withoutAddress(plugin, [], [0], address));
      expect(shown).toEqual(goes);
      expect(JSON.stringify(sent).toLowerCase()).not.toContain(address.split("<").pop()!.replace(">", "").toLowerCase());
    }
  });

  it("an email of a batch that nobody is left in doesn't go out, and the others do as they were", () => {
    const { goes, sent } = both(EMAIL_CARD, withoutAddress(EMAIL_CARD, [], [1], "jamie@brightside.example"));
    expect(goes.map((call) => call === null)).toEqual([false, true, false]);
    expect([sent[0], sent[2]]).toEqual([EMAIL_CARD.inputs![0], EMAIL_CARD.inputs![2]]);
  });

  it("an HTML email's text can't be changed, and isn't sent as if it was", () => {
    const plugin = CARDS["an email in HTML"]!;
    const { sent } = both(plugin, withText(plugin, [], 0, { body: "Another text." }));
    expect(sent).toEqual(plugin.inputs);
  });
});
