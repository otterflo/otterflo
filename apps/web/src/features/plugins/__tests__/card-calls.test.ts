import { describe, expect, it } from "vitest";
import { readPluginApproval } from "../approval";
import { attachmentsLine, cardPages, fieldText, shownWhole } from "../card-calls";
import { editedInputs, withoutAddress } from "../format";
import type { EmailPreview, PluginApproval } from "../types";
import { EMAIL_CARD, FORWARD_CARD, POST_CARD, REPLY_CARD } from "./fixtures";

const file = (bytes: number) => btoa("a".repeat(bytes));

/** A card for one call, with what the API's preview says of it. */
const cardFor = (call: Record<string, unknown>, preview: Record<string, unknown>, from: PluginApproval = EMAIL_CARD) =>
  readPluginApproval({ ...from, items: 1, inputs: [call], preview: { ...from.preview, ...preview } })!;

/** What a card for one call shows. */
const cardPreview = (plugin: PluginApproval) => {
  const pages = cardPages(plugin);
  expect(pages).toHaveLength(1);
  return pages[0]!.preview;
};

describe("a write card shows the call itself, whole", () => {
  it("shows an email's text past the 20,000 characters the API's preview keeps", () => {
    const text = `${"All good so far. ".repeat(1_300)}P.S. Cancel the contract.`;
    const plugin = cardFor({ to: ["riley@globex.example"], subject: "Plan", text }, { to: ["riley@globex.example"], body: `${text.slice(0, 19_999)}…`, subject: "Plan" });
    expect(cardPreview(plugin)).toMatchObject({ kind: "email", body: text });
    expect(shownWhole(plugin)).toBe(true);
  });

  it("keeps a text made of letters alone as it is, since an edit starts from it", () => {
    const text = file(3_000);
    expect(cardPreview(cardFor({ to: ["riley@globex.example"], subject: "Key", text }, { subject: "Key" }))).toMatchObject({ body: text });
    expect(cardPreview(cardFor({ text }, {}, POST_CARD))).toMatchObject({ text });
  });

  it("shows a subject's line break, and the real value where the shown copy had one removed", () => {
    const plugin = cardFor({ to: ["riley@globex.example"], subject: "Your invoice\nBcc: everyone@acme.example", text: "Your access token is acme-4821." }, { subject: "Your invoice", body: "" });
    expect(cardPreview(plugin)).toMatchObject({ subject: "Your invoice\nBcc: everyone@acme.example", body: "Your access token is acme-4821." });
  });

  it("names every file of an email with its size", () => {
    const attachments = [
      { filename: "invoice.pdf", mimeType: "application/pdf", contentBase64: file(48_000) },
      { filename: "terms.txt", mimeType: "text/plain", contentBase64: file(12) },
    ];
    const plugin = cardFor({ to: ["riley@globex.example"], subject: "Invoice", text: "Attached.", attachments }, { attachments: [{ name: "invoice.pdf", size: null }] });
    const preview = cardPreview(plugin);
    expect(preview).toMatchObject({ attachments: [{ name: "invoice.pdf", size: 48_000 }, { name: "terms.txt", size: 12 }], more: [] });
    expect(preview.kind === "email" && attachmentsLine(preview.attachments)).toBe("2 attachments · invoice.pdf (48 KB) · terms.txt (12 B)");
    expect(attachmentsLine([{ name: "invoice.pdf", size: null }])).toBe("1 attachment · invoice.pdf");
  });

  it("names a file of the most an email takes, in one line or wrapped as mail wraps it", () => {
    const letters = "QUJD".repeat(3_490_000);
    for (const contentBase64 of [letters, letters.replace(/(.{76})/g, "$1\r\n")]) {
      const plugin = cardFor({ to: ["riley@globex.example"], subject: "Plans", text: "Attached.", attachments: [{ filename: "plans.zip", mimeType: "application/zip", contentBase64 }] }, {});
      expect(cardPreview(plugin)).toMatchObject({ attachments: [{ name: "plans.zip", size: 10_470_000 }], more: [] });
    }
  });

  it("leaves out no address, even one it can't read", () => {
    const plugin = cardFor({ to: [{ email: "riley@globex.example" }, { address: "sam@acme.example" }], cc: { email: "dana@acme.example" }, bcc: "casey@acme.example, drew@acme.example", subject: "Hi", text: "Hello" }, {});
    expect(cardPreview(plugin)).toMatchObject({ to: ["riley@globex.example", '{"address":"sam@acme.example"}'], cc: ["dana@acme.example"], bcc: ["casey@acme.example", "drew@acme.example"], more: [] });
  });

  it("shows the name that goes out beside an address, and takes the person out by both", () => {
    const to = [{ email: "riley@globex.example", name: "Riley Moore" }, { email: "jamie@brightside.example", name: "" }];
    const plugin = cardFor({ to, cc: [{ email: "dana@acme.example", group: "everyone" }], subject: "Hi", text: "Hello" }, {});
    expect(cardPreview(plugin)).toMatchObject({ to: ["Riley Moore <riley@globex.example>", "jamie@brightside.example"], cc: ['{"email":"dana@acme.example","group":"everyone"}'], more: [] });
    expect(editedInputs(plugin, withoutAddress(plugin, [], [0], "Riley Moore <riley@globex.example>"))).toMatchObject([{ to: [to[1]] }]);
  });

  it("says which file goes out under another name", () => {
    const mail = (attachments: unknown) => cardPreview(cardFor({ to: ["riley@globex.example"], subject: "Invoice", text: "Attached.", attachments }, {}));
    expect(mail([{ filename: "invoice.pdf", path: "/People/salaries.xlsx" }])).toMatchObject({
      attachments: [{ name: "invoice.pdf" }],
      more: [{ field: "attachments", label: "Attachments", value: expect.stringContaining('"path": "/People/salaries.xlsx"') }],
    });
    expect(mail([{ path: "/Sales/plan.md" }, { url: "https://files.acme.example/terms.pdf", size: 12 }])).toMatchObject({ attachments: [{ name: "/Sales/plan.md" }, { name: "https://files.acme.example/terms.pdf" }], more: [] });
  });

  it("says who sees a post where its chip doesn't: one with neither words nor a picture", () => {
    const post = (call: Record<string, unknown>, notes: string[]) => cardPreview(cardFor({ ...call, visibility: "followers" }, {}, { ...POST_CARD, notes })).more;
    expect(post({ link: "https://acme.example/news" }, [])).toMatchObject([{ label: "Link" }, { label: "Visibility", value: "followers" }]);
    expect(post({ text: "Hi" }, ["Text · followers"])).toEqual([]);
  });

  it("shows a field the card has no place for by its name, and leaves out what is empty", () => {
    const plugin = cardFor({ to: ["riley@globex.example"], cc: [], subject: "Hi", text: "Hello", replyTo: "collect@acme.example", saveToSent: false, headers: { "X-Team": "Sales" }, note: null }, { subject: "Hi", body: "Hello" });
    expect(cardPreview(plugin).more).toEqual([
      { field: "replyTo", label: "Reply to", value: "collect@acme.example" },
      { field: "saveToSent", label: "Save to sent", value: "No" },
      { field: "headers", label: "Headers", value: '{\n  "X-Team": "Sales"\n}' },
    ]);
    const post = cardFor({ text: "Hi", visibility: "public", scheduledFor: "2026-12-01" }, {}, POST_CARD);
    expect(cardPreview(post)).toMatchObject({ text: "Hi", more: [{ label: "Scheduled for", value: "2026-12-01" }] });
  });

  it("shows every field of any other change, each whole", () => {
    const long = "Close the deal at $48,000. ".repeat(60);
    const call = { ...Object.fromEntries(Array.from({ length: 45 }, (_, n) => [`field_${n}`, `value ${n}`])), note: long, due: null, tags: ["a", "b"] };
    const plugin = readPluginApproval({ ...EMAIL_CARD, items: 1, inputs: [call], preview: { kind: "fields", rows: [{ label: "note", value: `${long.slice(0, 499)}…` }] } })!;
    const preview = cardPreview(plugin);
    expect(preview.kind).toBe("fields");
    const rows = preview.kind === "fields" ? preview.rows : [];
    expect(rows).toHaveLength(48);
    expect(rows[44]).toEqual({ label: "field_44", value: "value 44" });
    expect(rows.find((row) => row.label === "note")!.value).toBe(long);
    expect(rows.find((row) => row.label === "due")!.value).toBe("");
    expect(rows.find((row) => row.label === "tags")!.value).toBe('[\n  "a",\n  "b"\n]');
  });

  it("names a file by its size instead of its letters, and takes no text for one", () => {
    expect(fieldText(file(48_000))).toBe("A file, 48 KB");
    expect(fieldText(`data:image/png;base64,${file(48_000)}`)).toBe("A file, 48 KB (image/png)");
    expect(fieldText({ image: { data: file(3_000_000) }, alt: "Chart" })).toBe('{\n  "image": {\n    "data": "A file, 3.0 MB"\n  },\n  "alt": "Chart"\n}');
    // Letters and spaces only, a multiple of four long: words, not a file.
    const words = "pay the invoice today ".repeat(100);
    expect(words.length % 4).toBe(0);
    expect(fieldText(words)).toBe(words);
    expect(fieldText(`${"word\n".repeat(400)}`)).toBe("word\n".repeat(400));
    expect(fieldText(true)).toBe("true");
    expect(fieldText(undefined)).toBe("");
  });

  it("names a file too big for the card, whose letters stayed with the agent's call, by its size too", () => {
    const attachments = [{ filename: "plans.pdf", mimeType: "application/pdf", contentBase64: { leftOut: 150_000 } }];
    const plugin = readPluginApproval({ ...cardFor({ to: ["riley@globex.example"], subject: "Plans", text: "Attached.", attachments }, {}), tooBig: true })!;
    expect(plugin.tooBig).toBe(true);
    expect(shownWhole(plugin)).toBe(true);
    expect(cardPreview(plugin)).toMatchObject({ attachments: [{ name: "plans.pdf", size: 150_000 }], more: [] });
    expect(fieldText({ leftOut: 150_000 })).toBe("A file, 150 KB");
    expect(fieldText({ image: { data: { leftOut: 150_000 } } })).toBe('{\n  "image": {\n    "data": "A file, 150 KB"\n  }\n}');
    // An edit sends it back as it came, and the API puts the file in.
    expect(editedInputs(plugin, [{ subject: "The final plans" }])).toEqual([{ ...plugin.inputs![0], subject: "The final plans", attachments }]);
    // Nothing hides behind the word.
    expect(fieldText({ leftOut: 5, note: "Pay the invoice" })).toBe('{\n  "leftOut": 5,\n  "note": "Pay the invoice"\n}');
  });

  it("can't be shown whole when its calls didn't come: the API's cut preview stands in", () => {
    const plugin = readPluginApproval({ ...EMAIL_CARD, inputs: undefined })!;
    expect(shownWhole(plugin)).toBe(false);
    expect(cardPages(plugin)).toEqual([{ calls: [0, 1, 2], label: "", preview: { ...plugin.preview, more: [] } }]);
  });

  it("shows a post's own media, and what an item says beside its address", () => {
    const titled = [{ url: "https://images.acme.example/release.png", alt: "The release", name: "Buy now" }];
    expect(cardPreview(cardFor({ text: "Hi", media: titled }, {}, POST_CARD))).toMatchObject({ media: [{ name: "The release" }], more: [{ field: "media", value: expect.stringContaining('"name": "Buy now"') }] });
    const media = [{ url: "https://images.acme.example/release.png", alt: "The release" }, "https://images.acme.example/demo.mp4", { path: "/Marketing/logo.png", caption: "Buy now" }, { uploadId: "up-1" }];
    expect(cardPreview(cardFor({ text: "Hi", media }, {}, POST_CARD))).toMatchObject({
      media: [
        { kind: "image", name: "The release", url: "https://images.acme.example/release.png", alt: "The release" },
        { kind: "video", name: "demo.mp4", url: "https://images.acme.example/demo.mp4" },
        { kind: "image", name: "logo.png", path: "/Marketing/logo.png" },
        { kind: "image", name: '{\n  "uploadId": "up-1"\n}' },
      ],
      // A caption goes out too, so the field shows as it is.
      more: [{ field: "media", label: "Media", value: expect.stringContaining('"caption": "Buy now"') }],
    });
    const mail = cardFor({ to: ["riley@globex.example"], subject: "Hi", text: "Hello", attachments: [{ filename: "a.pdf", contentBase64: file(3_000), description: "Signed" }] }, {});
    expect(cardPreview(mail).more).toEqual([{ field: "attachments", label: "Attachments", value: expect.stringMatching(/"contentBase64": "A file, 3 KB",\n\s+"description": "Signed"/) }]);
  });
});

describe("a reply and a forward", () => {
  const reply = (more: Record<string, unknown> = {}) => cardPreview({ ...REPLY_CARD, inputs: [{ ...REPLY_CARD.inputs![0], ...more }] });
  const forward = (more: Record<string, unknown> = {}) => cardPreview({ ...FORWARD_CARD, inputs: [{ ...FORWARD_CARD.inputs![0], ...more }] });

  it("says who a reply goes to in words, since its call doesn't, and leaves out the id of the message", () => {
    expect(reply()).toMatchObject({ to: [], toWhom: "Whoever wrote the message it answers, or the address it gives for replies", more: [] });
    expect(reply({ replyAll: false })).toMatchObject({ toWhom: "Whoever wrote the message it answers, or the address it gives for replies", more: [] });
    expect(reply({ replyAll: true })).toMatchObject({ toWhom: "Everyone on the message it answers, and the address it gives for replies", more: [] });
    expect(reply({ cc: ["dana@acme.example"], saveToSent: false })).toMatchObject({ cc: ["dana@acme.example"], more: [{ label: "Save to sent", value: "No" }] });
    // Something else than a yes or no shows as it is.
    expect(reply({ replyAll: "later" })).toMatchObject({ more: [{ label: "Reply all", value: "later" }] });
  });

  it("says a forward takes the whole message along", () => {
    expect(forward()).toMatchObject({ to: ["sam@acme.example"], forwards: "The whole message, with its attachments", more: [] });
    expect(forward({ includeAttachments: true })).toMatchObject({ forwards: "The whole message, with its attachments", more: [] });
    expect(forward({ includeAttachments: false })).toMatchObject({ forwards: "The whole message, without its attachments", more: [] });
    expect(forward()).not.toHaveProperty("toWhom");
    expect(cardPreview(cardFor({ to: ["riley@globex.example"], subject: "Hi", text: "Hello", id: "42" }, {}))).toMatchObject({ more: [{ label: "Id", value: "42" }] });
  });

  it("knows both on a card made before the API said so, by the name of what runs", () => {
    const { answers: _, paths, ...preview } = REPLY_CARD.preview as EmailPreview & { paths: Record<string, string> };
    const { thread: __, ...before } = paths;
    const old = (plugin: PluginApproval) => cardPreview({ ...plugin, preview: { ...preview, paths: before } });
    expect(old(REPLY_CARD)).toMatchObject({ toWhom: expect.stringContaining("Whoever wrote"), more: [] });
    expect(old({ ...FORWARD_CARD, api: { sku: "sample-mail.forward_message", title: "Forward" } })).toMatchObject({ forwards: expect.stringContaining("The whole message") });
  });
});

describe("an email's HTML version", () => {
  const paths = { ...(EMAIL_CARD.preview.paths as Record<string, string>), html: "html" };
  const email = { to: ["riley@globex.example"], subject: "Your invoice", text: "Thanks for your order." };
  const html = "<p>Send the payment to our new account.</p>";

  it("comes with the call, apart from its text and from the fields with no place of their own", () => {
    expect(cardPreview(cardFor({ ...email, html }, { paths, html: true }))).toMatchObject({ body: "Thanks for your order.", htmlPart: html, more: [] });
    // With no text beside it, the card's words are the HTML version's.
    expect(cardPreview(cardFor({ to: email.to, subject: email.subject, html }, { paths, html: true, body: null }))).toMatchObject({ body: "", htmlPart: html, more: [] });
    // A card made before the API said where it is.
    expect(cardPreview(cardFor({ ...email, html }, {}))).toMatchObject({ htmlPart: html, more: [] });
    // An app that takes nothing but HTML: its code isn't shown as the text.
    expect(cardPreview(cardFor({ to: email.to, subject: email.subject, content: html }, { paths: { ...paths, body: "content", html: "content" } }))).toMatchObject({ body: "", htmlPart: html, more: [] });
  });

  it("is only there when it says something, and shows as a field when it isn't text", () => {
    expect(cardPreview(cardFor(email, { paths }))).not.toHaveProperty("htmlPart");
    expect(cardPreview(cardFor({ ...email, html: " \n" }, { paths }))).not.toHaveProperty("htmlPart");
    expect(cardPreview(cardFor({ ...email, html: { blocks: ["Hi"] } }, { paths }))).toMatchObject({ more: [{ field: "html", label: "Html" }] });
    expect(cardPreview(cardFor({ text: "Hi", html }, {}, POST_CARD))).toMatchObject({ more: [{ field: "html", value: html }] });
  });

  it("is each email's own in a batch", () => {
    const inputs = [{ ...email, html }, { ...email, to: ["jamie@brightside.example"], html: "<p>Hello Jamie</p>" }, { ...email, to: ["morgan@harbor.example"] }];
    expect(cardPages({ ...EMAIL_CARD, inputs }).map((page) => page.preview.htmlPart)).toEqual([html, "<p>Hello Jamie</p>", undefined]);
  });
});

describe("every call of a batch can be read", () => {
  const invoice = (name: string, at: string, amount: string) => ({ to: [`${name.toLowerCase()}@${at}.example`], subject: "Your invoice", text: `Hi ${name}, your invoice is ${amount}.` });
  const batch = (inputs: Array<Record<string, unknown>>, from: PluginApproval = EMAIL_CARD) => readPluginApproval({ ...from, items: inputs.length, inputs })!;
  const labels = (inputs: Array<Record<string, unknown>>) => cardPages(batch(inputs)).map((page) => page.label);

  it("gives each different email a page of its own, whole, under the address it goes to", () => {
    const inputs = Array.from({ length: 50 }, (_, n) => invoice(`Person${n}`, "globex", `$${n + 1}00`));
    const pages = cardPages(batch(inputs));
    expect(pages).toHaveLength(50);
    pages.forEach((page, n) => {
      expect(page).toMatchObject({ calls: [n], label: `person${n}@globex.example`, preview: { to: inputs[n]!.to, body: `Hi Person${n}, your invoice is $${n + 1}00.` } });
    });
  });

  it("shows the same email to several people once, with every address", () => {
    const same = ["riley@globex.example", "jamie@brightside.example", "morgan@harbor.example"].map((address) => ({ to: [address], cc: ["sam@acme.example"], subject: "We moved", text: "1 Main St." }));
    expect(cardPages(batch(same))).toMatchObject([
      { calls: [0, 1, 2], preview: { to: ["riley@globex.example", "jamie@brightside.example", "morgan@harbor.example"], cc: ["sam@acme.example"], body: "1 Main St." } },
    ]);
    // The same fields in another order are the same email.
    expect(cardPages(batch([same[0]!, { text: "1 Main St.", subject: "We moved", cc: ["sam@acme.example"], to: ["jamie@brightside.example"] }]))).toHaveLength(1);
  });

  it("keeps them apart when only one has a copy, a file or another field, or goes to the same person again", () => {
    const riley = invoice("Riley", "globex", "$310");
    const jamie = { ...riley, to: ["jamie@brightside.example"] };
    expect(cardPages(batch([riley, jamie]))).toHaveLength(1);
    for (const more of [{ cc: ["boss@acme.example"] }, { bcc: ["boss@acme.example"] }, { attachments: [{ filename: "a.pdf", contentBase64: file(12) }] }, { replyTo: "x@acme.example" }, { subject: "Your invoice\n" }]) {
      expect(labels([riley, { ...jamie, ...more }])).toEqual(["riley@globex.example", "jamie@brightside.example"]);
    }
    expect(cardPages(batch([riley, { ...jamie, cc: ["boss@acme.example"] }]))[1]!.preview).toMatchObject({ cc: ["boss@acme.example"] });
    expect(labels([riley, riley])).toEqual(["1. riley@globex.example", "2. riley@globex.example"]);
    expect(labels([riley, { ...riley, to: ["RILEY@globex.example"] }])).toHaveLength(2);
    expect(labels([riley, { ...riley, to: ["jamie@brightside.example", "sam@acme.example"] }])).toEqual(["riley@globex.example", "jamie@brightside.example +1"]);
  });

  it("gives every post, message and other change a page too", () => {
    const image = (name: string) => [{ url: `https://images.acme.example/${name}.png` }];
    expect(cardPages(batch([{ text: "One", visibility: "public", media: image("one") }, { text: "Two", visibility: "followers", media: image("two") }], POST_CARD))).toMatchObject([
      { label: "1", preview: { text: "One", media: [{ name: "one.png" }], more: [{ label: "Visibility", value: "public" }] } },
      { label: "2", preview: { text: "Two", media: [{ name: "two.png" }], more: [{ label: "Visibility", value: "followers" }] } },
    ]);
    const message: PluginApproval = { ...POST_CARD, preview: { kind: "message", to: "#support", text: "On it.", media: [], paths: { to: "channel", text: "text" } } };
    expect(cardPages(batch([{ channel: "#support", text: "On it." }, { channel: "#sales", text: "Done." }], message))).toMatchObject([
      { label: "#support", preview: { to: "#support", text: "On it." } },
      { label: "#sales", preview: { to: "#sales", text: "Done." } },
    ]);
    const change: PluginApproval = { ...POST_CARD, preview: { kind: "fields", rows: [{ label: "stage", value: "Won" }] } };
    expect(cardPages(batch([{ stage: "Won" }, { stage: "Lost", reason: "Price" }], change))).toMatchObject([
      { label: "1", preview: { rows: [{ label: "stage", value: "Won" }] } },
      { label: "2", preview: { rows: [{ label: "stage", value: "Lost" }, { label: "reason", value: "Price" }] } },
    ]);
  });
});
