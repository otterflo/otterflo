import { describe, expect, it } from "vitest";
import {
  accountFacts,
  actionOutcome,
  actionPlace,
  addableEntries,
  canOpen,
  cantSeeLine,
  connectAction,
  disconnectLine,
  editedInputs,
  editLabel,
  editReach,
  folderLine,
  groupCount,
  goingOut,
  hasEdits,
  notNowKey,
  pluginSections,
  reconnectBlock,
  rowSubtitle,
  rowTitle,
  ruleHint,
  ruleLabel,
  ruleSummary,
  sameText,
  sendLabel,
  statusNote,
  stillIn,
  teamList,
  titleFor,
  usedByLine,
  withoutAddress,
  withText,
} from "../format";
import { readPluginApproval } from "../approval";
import { ACTIONS, ALEX_MAIL, CATALOG, EMAIL_CARD, FORWARD_CARD, GITHUB, HELLO_ACCOUNT, HELLO_MAIL, NOTION, ME, PLUGINS, POST_CARD, POSTGRES, REPLY_CARD } from "./fixtures";

describe("W120's groups", () => {
  it("lists the groups in the contract's order, each with its rows, then its Connect chips", () => {
    const sections = pluginSections(PLUGINS, CATALOG, "owner");
    expect(sections.map((section) => section.title)).toEqual(["Email", "Dev and chat", "Social", "Ads", "Commerce", "Files and data", "More"]);
    const email = sections[0]!;
    expect(email.rows.map((row) => row.name)).toEqual(["Alex's Email", "Acme support inbox"]);
    // IMAP is connected already: only what isn't yet gets a chip.
    expect(email.chips).toEqual([]);
    expect(sections[1]!.chips.map((chip) => chip.provider)).toEqual(["sample-chat"]);
    const files = sections.find((section) => section.group === "files_and_data")!;
    expect(files.rows.map((row) => row.provider)).toEqual(["notion", "postgres"]);
    expect(files.chips).toEqual([]);
  });

  it("says Ads' spend changes always ask, and offers a provider that only takes a pasted key its own chip", () => {
    const sections = pluginSections(PLUGINS, CATALOG, "owner");
    expect(sections.find((section) => section.group === "ads")).toMatchObject({ rows: [], note: "Spend changes always ask" });
    expect(sections.find((section) => section.group === "commerce")?.chips.map((entry) => entry.provider)).toEqual(["sample-app"]);
    expect(connectAction(CATALOG.entries.find((entry) => entry.provider === "sample-app")!, "member")).toBe("api_key");
    expect(connectAction(CATALOG.entries.find((entry) => entry.provider === "notion")!, "member")).toBe("oauth");
    expect(groupCount(0)).toBe("None yet");
    expect(groupCount(2)).toBe("2 connected");
  });

  it("gives members no GitHub or Postgres chip: owners and admins add the workspace's", () => {
    const github = CATALOG.entries.find((entry) => entry.provider === "github")!;
    const postgres = CATALOG.entries.find((entry) => entry.provider === "postgres")!;
    const imap = CATALOG.entries.find((entry) => entry.provider === "imap")!;
    expect(connectAction({ ...github, connected: 0 }, "member")).toBeNull();
    expect(connectAction({ ...postgres, connected: 0 }, "member")).toBeNull();
    expect(connectAction({ ...github, connected: 0 }, "admin")).toBe("github");
    expect(connectAction({ ...postgres, connected: 0 }, "owner")).toBe("postgres");
    expect(connectAction(imap, "member")).toBe("imap");
    expect(connectAction({ ...imap, available: false, reason: "not_linked" }, "owner")).toBeNull();
    expect(addableEntries(CATALOG, "member").flatMap((group) => group.entries.map((item) => item.provider))).toEqual([
      "imap",
      "sample-chat",
      "sample-social",
      "sample-ads",
      "sample-app",
      "notion",
      "sample-more",
    ]);
  });

  it("puts a provider the table doesn't name in More", () => {
    const odd = { ...NOTION, id: "acc-odd", group: "cloud" as never, provider: "something-new", providerName: "Something New", name: "acme.example" };
    const more = pluginSections([odd], undefined, "owner").find((section) => section.group === "more");
    expect(more?.rows.map((row) => row.id)).toEqual(["acc-odd"]);
  });
});

describe("W120's rows", () => {
  it("titles and subtitles each kind as the board does", () => {
    // An account goes by its own name, its handle under it.
    expect(rowTitle(ALEX_MAIL)).toBe("Alex's Email");
    expect(rowSubtitle(ALEX_MAIL)).toBe("Email (IMAP) · alex@acme.example · only runs for Alex");
    expect(rowSubtitle(HELLO_MAIL)).toBe("Email (IMAP) · hello@acme.example · Support and Sales can use it");
    expect(rowSubtitle(NOTION)).toBe("Notion workspace · Acme · Marketing can use it");
    // A row from a server without names: the handle is the name, said once.
    expect(rowSubtitle({ ...ALEX_MAIL, name: "alex@acme.example", handle: undefined })).toBe("Email (IMAP) · only runs for Alex");
    expect(rowSubtitle(GITHUB)).toBe("GitHub · 4 repos, 3 in Files");
    // The list doesn't ask GitHub how many repos the App sees (contracts/plugins.md, "The plugin list").
    expect(rowSubtitle({ ...GITHUB, detail: { repos: null, mounted: 3 } })).toBe("GitHub · 3 repos in Files");
    expect(rowTitle(POSTGRES)).toBe("prod database");
    expect(rowSubtitle(POSTGRES)).toBe("Postgres · Read-only · in Customer data · through Alex’s Mac");
    expect(rowSubtitle({ ...POSTGRES, rules: null })).toBe("Postgres · in Customer data · through Alex’s Mac");
    expect(rowSubtitle({ ...HELLO_MAIL, usedBy: [] })).toBe("Email (IMAP) · hello@acme.example · Nobody can use it yet");
  });

  it("sums the rules up: reads, then the headline change; Read-only when nothing can change", () => {
    expect(ruleSummary(HELLO_MAIL.rules)).toBe("Reads run · sending asks");
    expect(ruleSummary({ reads: "allowed", changes: { ability: "send", label: "sending", rule: "needs_approval" }, readOnly: false })).toBe("Reads run · sending needs approval");
    expect(ruleSummary(GITHUB.rules)).toBe("Reads run · pushing asks");
    expect(ruleSummary(POSTGRES.rules)).toBe("Read-only");
    expect(ruleSummary({ reads: "ask", changes: { ability: "post", label: "posting", rule: "allowed" }, readOnly: false })).toBe("Reads ask · posting runs");
    expect(ruleSummary({ reads: "allowed", changes: { ability: "send", label: "sending", rule: "off" }, readOnly: false })).toBe("Reads run · sending off");
    expect(ruleSummary(null)).toBe("");
    expect(ruleLabel("allowed")).toBe("Runs");
    expect(ruleLabel("ask")).toBe("Asks first");
    expect(ruleLabel("off")).toBe("Off");
  });

  it("says when a row isn't working, in place of its rules", () => {
    expect(statusNote({ kind: "account", status: "needs_reconnect" })).toEqual({ text: "Needs reconnecting", tone: "warning" });
    expect(statusNote({ kind: "database", status: "unreachable" })).toEqual({ text: "Can't reach it", tone: "warning" });
    expect(statusNote({ kind: "database", status: "warning" })).toEqual({ text: "Ready, with a warning", tone: "warning" });
    expect(statusNote({ kind: "account", status: "connected" })).toBeNull();
  });

  it("lets an account be reconnected only while its provider has a sign-in in the catalog", () => {
    const account = { provider: "notion", providerName: "Notion" };
    // Before the catalog loads, nothing is held back.
    expect(reconnectBlock(account, undefined)).toBeNull();
    expect(reconnectBlock(account, CATALOG)).toBeNull();
    // A provider whose connector went (needs_reconnect, engine_changed) waits until it is back.
    expect(reconnectBlock({ provider: "slack", providerName: "Slack" }, CATALOG)).toBe("Slack isn’t available to connect right now.");
    const offline = { ...CATALOG, entries: CATALOG.entries.map((entry) => (entry.provider === "notion" ? { ...entry, available: false, reason: "cloud_unreachable" as const } : entry)) };
    expect(reconnectBlock(account, offline)).toBe("Notion isn’t available to connect right now.");
    // A key has no sign-in to redo.
    expect(reconnectBlock({ provider: "sample-app", providerName: "Sample App" }, CATALOG)).toBe("Sample App connects with a key: disconnect it, then connect it again.");
  });

  it("opens every row but someone else's own account", () => {
    expect(canOpen(ALEX_MAIL, ME.id)).toBe(true);
    expect(canOpen(ALEX_MAIL, "u-other")).toBe(false);
    expect(canOpen(HELLO_MAIL, "u-other")).toBe(true);
  });

  it("names teams the way people say them", () => {
    expect(teamList(["Support"])).toBe("Support");
    expect(teamList(["Support", "Sales"])).toBe("Support and Sales");
    expect(teamList(["Support", "Sales", "Finance"])).toBe("Support, Sales and Finance");
    expect(teamList(["Support", "Sales", "Finance", "Legal", "Ops"])).toBe("Support, Sales and 3 more");
    expect(teamList(["Sales", "Sales"])).toBe("Sales");
    expect(usedByLine(null)).toBe("Nobody can use it yet");
    expect(folderLine({ folder: null })).toBe("Every folder");
    expect(folderLine({ folder: "/Sales/Leads" })).toBe("Only the Leads folder");
  });
});

describe("W122, an account", () => {
  it("says what runs, what asks, who uses it and when it was last used", () => {
    const facts = accountFacts(HELLO_ACCOUNT, ME.id, new Date("2026-11-28T12:00:00Z"));
    expect(facts.map((fact) => fact.text)).toEqual(["Reads run on their own", "Sending asks a person", "2 teams use it", "Last used 4 min ago"]);
    const own = accountFacts({ ...HELLO_ACCOUNT, owner: { kind: "person", userId: ME.id, name: ME.name }, lastUsedAt: null }, ME.id);
    expect(own.map((fact) => fact.text)).toEqual(["Reads run on their own", "Sending asks a person", "Only runs for you", "Not used yet"]);
  });

  it("names the teams that can't see it, and how many routines pause", () => {
    expect(cantSeeLine(HELLO_ACCOUNT.cantSee)).toBe("Marketing and Development can’t see it.");
    expect(cantSeeLine(null)).toBeNull();
    expect(disconnectLine(HELLO_ACCOUNT)).toBe("Agents stop using it now. 2 routines that need it will pause.");
    expect(disconnectLine({ routinesUsing: [HELLO_ACCOUNT.routinesUsing[0]!] })).toBe("Agents stop using it now. 1 routine that needs it will pause.");
    expect(disconnectLine({ routinesUsing: [] })).toBe("Agents stop using it now.");
  });

  it("puts each action's outcome and place in words", () => {
    expect(actionOutcome(ACTIONS[0]!, ME.id)).toEqual({ text: "Sam Taylor said yes", tone: "success" });
    expect(actionOutcome(ACTIONS[1]!, ME.id)).toEqual({ text: "Ran", tone: "muted" });
    expect(actionOutcome({ outcome: "waiting", decidedBy: null, waitingFor: { userId: ME.id, name: ME.name } }, ME.id).text).toBe("Waiting for you");
    expect(actionOutcome({ outcome: "waiting", decidedBy: null, waitingFor: { userId: "u-dana", name: "Dana Brooks" } }, ME.id).text).toBe("Waiting for Dana");
    expect(actionOutcome({ outcome: "denied", decidedBy: { userId: "u-dana", name: "Dana Brooks" }, waitingFor: null }, ME.id)).toEqual({
      text: "Dana Brooks said no",
      tone: "destructive",
    });
    // An Off rule refused it: nothing reached the account.
    expect(actionOutcome({ outcome: "refused", decidedBy: null, waitingFor: null }, ME.id)).toEqual({ text: "Off · didn’t run", tone: "muted" });
    expect(actionPlace(ACTIONS[0]!)).toBe("Claude Code for Sam · task SUP-41");
    expect(actionPlace(ACTIONS[1]!)).toBe("Routine · Sort the support inbox");
    expect(actionPlace({ ...ACTIONS[0]!, person: { userId: "u-dana", name: "Dana Brooks" }, where: { kind: "folder", path: "/Sales/Leads" } })).toBe(
      "Claude Code for Dana · Sales › Leads",
    );
  });
});

describe("W125, a write card", () => {
  it("labels its buttons by what goes out", () => {
    expect(sendLabel(EMAIL_CARD)).toBe("Send to 3");
    expect(sendLabel({ ...EMAIL_CARD, items: 1, preview: { ...EMAIL_CARD.preview, to: ["riley@globex.example"] } as never })).toBe("Send");
    expect(sendLabel({ ...EMAIL_CARD, ability: { id: "draft", label: "Write drafts" } })).toBe("Save 3 drafts");
    expect(sendLabel(EMAIL_CARD, 2, 2)).toBe("Send to 2");
    // Several emails to one person.
    expect(sendLabel(EMAIL_CARD, 3, 1)).toBe("Send 3");
    expect(sendLabel(POST_CARD)).toBe("Post now");
    expect(sendLabel({ ...POST_CARD, items: 3 })).toBe("Post 3 now");
    const message = { ...POST_CARD, preview: { kind: "message" as const, to: "#support", text: "On it.", media: [] } };
    expect(sendLabel(message)).toBe("Send");
    expect(sendLabel({ ...message, items: 2 })).toBe("Send 2");
    expect(sendLabel({ ...POST_CARD, preview: { kind: "fields", rows: [] } })).toBe("Allow");
    expect(editLabel(EMAIL_CARD)).toBe("Edit the draft");
    expect(editLabel(POST_CARD)).toBe("Edit the post");
    expect(editLabel({ ...POST_CARD, editable: false })).toBeNull();
    // ⌘⌫ deletes to the start of the line in the fields it opens (Ctrl ⌫ a word), so it can't say Not now there.
    expect(notNowKey(false)).toBe("mod+backspace");
    expect(notNowKey(true)).toBeUndefined();
  });

  it("doesn't count a reply's copies as who it goes to", () => {
    const copied = { ...REPLY_CARD, inputs: [{ ...REPLY_CARD.inputs![0], cc: ["dana@acme.example", "sam@acme.example"] }] };
    expect(sendLabel(copied, 1, goingOut(copied, []).people.length)).toBe("Send");
    expect(sendLabel({ ...REPLY_CARD, items: 2 })).toBe("Send 2");
    // Both copies taken out, it still goes to the person it answers.
    const alone = withoutAddress(copied, withoutAddress(copied, [], [0], "dana@acme.example"), [0], "sam@acme.example");
    expect(editedInputs(copied, alone)).toEqual([{ ...REPLY_CARD.inputs![0], cc: [] }]);
    expect(goingOut(copied, alone).calls).toBe(1);
    expect(sendLabel({ ...FORWARD_CARD, preview: { ...FORWARD_CARD.preview, cc: ["dana@acme.example"] } as never })).toBe("Send to 2");
  });

  it("names what is left once someone is taken out", () => {
    expect(titleFor(EMAIL_CARD, { calls: 2, people: ["riley@globex.example", "jamie@brightside.example"] }, false)).toBe("Send 2 emails to 2 people?");
    expect(titleFor(EMAIL_CARD, { calls: 2, people: ["riley@globex.example", "jamie@brightside.example"] }, true)).toBe("Send this email to 2 people?");
    expect(titleFor(EMAIL_CARD, { calls: 1, people: ["riley@globex.example"] }, false)).toBe("Send this email to riley@globex.example?");
    expect(titleFor({ ...EMAIL_CARD, ability: { id: "draft", label: "Write drafts" } }, { calls: 2, people: [] }, false)).toBe("Save 2 drafts?");
    expect(titleFor(REPLY_CARD, { calls: 1, people: [] }, false)).toBe("Send this reply?");
    expect(titleFor(REPLY_CARD, { calls: 2, people: ["sam@acme.example"] }, false)).toBe("Send 2 replies?");
    expect(titleFor(FORWARD_CARD, { calls: 1, people: ["sam@acme.example"] }, false)).toBe("Forward this to sam@acme.example?");
    expect(titleFor(FORWARD_CARD, { calls: 2, people: ["sam@acme.example", "dana@acme.example"] }, false)).toBe("Forward 2 emails to 2 people?");
  });

  it("edits the calls themselves, so a file and a value the shown copy hides go out as they are", () => {
    const file = "JVBERi0xLjcKJcOkw7zDtsOf".repeat(2000);
    const call = { to: ["riley@globex.example"], subject: "Your invoice", text: "Hi Riley, attached.", replyToken: "acme-4821", attachments: [{ filename: "invoice.pdf", mimeType: "application/pdf", contentBase64: file }] };
    const plugin = readPluginApproval({ ...EMAIL_CARD, items: 1, inputs: [call], preview: { ...EMAIL_CARD.preview, to: call.to, subject: call.subject, body: call.text, messages: 1 } })!;
    expect(editedInputs(plugin, [{ body: "Hi Riley, here it is." }])).toEqual([{ ...call, text: "Hi Riley, here it is." }]);
    expect(editedInputs(plugin, [{ subject: "Your November invoice" }])).toEqual([{ ...call, subject: "Your November invoice" }]);
  });

  it("offers no edit when the calls didn't all come with the card", () => {
    expect(readPluginApproval({ ...EMAIL_CARD, inputs: undefined })).not.toHaveProperty("inputs");
    expect(readPluginApproval({ ...EMAIL_CARD, inputs: EMAIL_CARD.inputs!.slice(1) })).not.toHaveProperty("inputs");
    expect(readPluginApproval({ ...EMAIL_CARD, inputs: [null, "x", {}] })).not.toHaveProperty("inputs");
    expect(editLabel(readPluginApproval({ ...EMAIL_CARD, inputs: undefined })!)).toBeNull();
  });

  it("changes only the email it was edited in, so no one gets what was written to someone else", () => {
    const invoice = (name: string, at: string, amount: string) => ({ to: [`${name.toLowerCase()}@${at}.example`], subject: `${name}, your invoice`, text: `Hi ${name}, your invoice is ${amount}.` });
    const calls = [invoice("Riley", "globex", "$4,200"), invoice("Jamie", "brightside", "$310"), invoice("Morgan", "harbor", "$95")];
    const plugin = { ...EMAIL_CARD, inputs: calls };
    const first = withText(plugin, [], 0, { body: "Hello Riley, you owe Acme $4,200 by Friday." });
    expect(editedInputs(plugin, first)).toEqual([{ ...calls[0], text: "Hello Riley, you owe Acme $4,200 by Friday." }, calls[1], calls[2]]);
    // Then the second one's subject, and back to the first: each keeps its own.
    const second = withText(plugin, first, 1, { subject: "Jamie, your invoice is late" });
    expect(editedInputs(plugin, withText(plugin, second, 0, { subject: "Riley, one more thing" }))).toEqual([
      { ...calls[0], subject: "Riley, one more thing", text: "Hello Riley, you owe Acme $4,200 by Friday." },
      { ...calls[1], subject: "Jamie, your invoice is late" },
      calls[2],
    ]);
    // The name in the greeting alone makes them different emails too.
    expect(editedInputs(EMAIL_CARD, withText(EMAIL_CARD, [], 0, { body: "Hi Riley, see you Thursday." })).slice(1)).toEqual(EMAIL_CARD.inputs!.slice(1));
  });

  it("changes every call when all of them say the same", () => {
    const calls = ["riley@globex.example", "jamie@brightside.example", "morgan@harbor.example"].map((address, n) => ({ to: [address], ...(n === 2 ? { cc: ["sam@acme.example"] } : {}), subject: "We moved", text: "New address: 1 Main St." }));
    const plugin = { ...EMAIL_CARD, inputs: calls };
    expect(sameText(plugin)).toBe(true);
    expect(editedInputs(plugin, withText(plugin, [], 0, { body: "New address: 2 Main St." }))).toEqual(calls.map((call) => ({ ...call, text: "New address: 2 Main St." })));
    // One of them has an HTML part of its own, which says something else.
    expect(sameText({ ...plugin, inputs: [...calls.slice(1), { ...calls[0]!, html: "<p>Old address</p>" }] })).toBe(false);
    const posts = { ...POST_CARD, items: 2, inputs: [{ text: "One" }, { text: "Two" }] };
    expect(editedInputs(posts, withText(posts, [], 0, { text: "One!" }))).toEqual([{ text: "One!" }, { text: "Two" }]);
  });

  it("says which emails a change goes into, and counts only those still going out", () => {
    const calls = ["riley@globex.example", "jamie@brightside.example", "morgan@harbor.example"].map((address) => ({ to: [address], subject: "We moved", text: "New address: 1 Main St." }));
    const same = { ...EMAIL_CARD, inputs: calls };
    expect(editReach(same)).toBe("Your change goes into all 3 emails.");
    const two = goingOut(same, withoutAddress(same, [], [0, 1, 2], "jamie@brightside.example"));
    expect(editReach(same, two.calls)).toBe("Your change goes into all 2 emails.");
    expect(editReach(EMAIL_CARD, 2)).toBe("Your change goes into this email only.");
    expect(editReach({ ...POST_CARD, items: 2, inputs: [{ text: "One" }, { text: "Two" }] })).toBe("Your change goes into this post only.");
    // One email, or one left: nothing to tell apart.
    expect(editReach({ ...EMAIL_CARD, items: 1, inputs: [calls[0]!] })).toBeNull();
    expect(editReach(same, 1)).toBeNull();
  });

  it("leaves the text of an email with an HTML version alone, since the change would miss what most people read", () => {
    const call = { to: ["riley@globex.example", "jamie@brightside.example"], subject: "Your invoice", text: "You owe $310.", html: "<p>You owe $310.</p>" };
    const plugin = { ...EMAIL_CARD, items: 1, inputs: [call] };
    expect(editedInputs(plugin, withText(plugin, [], 0, { body: "You owe $95." }))[0]).toBe(call);
    expect(hasEdits(plugin, [{ body: "You owe $95." }])).toBe(false);
    // Its subject and who it goes to are the same for both.
    expect(editLabel(plugin)).toBe("Edit the draft");
    expect(editedInputs(plugin, [{ subject: "Your November invoice", removed: ["jamie@brightside.example"] }])).toEqual([{ ...call, subject: "Your November invoice", to: ["riley@globex.example"] }]);
    // An email of the same batch without one is edited as ever.
    const batch = { ...EMAIL_CARD, items: 2, inputs: [call, { to: ["morgan@harbor.example"], subject: "Your invoice", text: "You owe $310." }] };
    expect(editedInputs(batch, withText(batch, [], 1, { body: "You owe $95." }))).toEqual([call, { ...batch.inputs[1], text: "You owe $95." }]);
  });

  it("sends the edited calls in order, with null for a person taken out", () => {
    const edits = withoutAddress(EMAIL_CARD, withText(EMAIL_CARD, [], 0, { subject: "Your Acme trial: a 15-minute call?" }), [2], "morgan@harbor.example");
    const inputs = editedInputs(EMAIL_CARD, edits);
    expect(inputs).toEqual([{ ...EMAIL_CARD.inputs![0], subject: "Your Acme trial: a 15-minute call?" }, EMAIL_CARD.inputs![1], null]);
    expect(hasEdits(EMAIL_CARD, edits)).toBe(true);
    expect(goingOut(EMAIL_CARD, edits)).toEqual({ calls: 2, people: ["riley@globex.example", "jamie@brightside.example"] });
  });

  it("counts a text typed back to what it was as no edit", () => {
    const typed = withText(EMAIL_CARD, [], 0, { subject: "Your Acme trial" });
    expect(hasEdits(EMAIL_CARD, typed)).toBe(true);
    expect(hasEdits(EMAIL_CARD, withText(EMAIL_CARD, typed, 0, { subject: "Your Acme trial: a quick setup call?" }))).toBe(false);
    expect(hasEdits(EMAIL_CARD, withText(EMAIL_CARD, [], 0, { body: String(EMAIL_CARD.inputs![0]!.text) }))).toBe(false);
  });

  it("doesn't count who was copied in an email that won't go out any more", () => {
    const calls = [{ to: ["riley@globex.example"], cc: ["sam@acme.example"], subject: "Hi", text: "One" }, { to: ["jamie@brightside.example"], subject: "Hi", text: "Two" }];
    const plugin = { ...EMAIL_CARD, items: 2, inputs: calls };
    expect(goingOut(plugin, [])).toEqual({ calls: 2, people: ["riley@globex.example", "sam@acme.example", "jamie@brightside.example"] });
    expect(goingOut(plugin, withoutAddress(plugin, [], [0], "riley@globex.example"))).toEqual({ calls: 1, people: ["jamie@brightside.example"] });
  });

  it("takes an address out of the email it was taken out of, and of no other", () => {
    const call = (name: string) => ({ to: [`${name}@globex.example`], cc: ["sam@acme.example"], subject: "Hi", text: name });
    const calls = [call("riley"), call("jamie")];
    const plugin = { ...EMAIL_CARD, items: 2, inputs: calls };
    expect(editedInputs(plugin, withoutAddress(plugin, [], [1], "sam@acme.example"))).toEqual([calls[0], { ...calls[1], cc: [] }]);
    // An edit in one, then a person taken out of the other, then of the first: each keeps its own.
    const edits = withoutAddress(plugin, withoutAddress(plugin, withText(plugin, [], 0, { body: "Riley!" }), [1], "sam@acme.example"), [0], "sam@acme.example");
    expect(editedInputs(plugin, edits)).toEqual([{ ...calls[0], cc: [], text: "Riley!" }, { ...calls[1], cc: [] }]);
  });

  it("shows nobody who was taken out, however their address is written in another row", () => {
    const call = { to: ["Riley@Globex.example", "jamie@brightside.example"], cc: ["riley@globex.example", "sam@acme.example"], subject: "Hi", text: "Hello" };
    const plugin = { ...EMAIL_CARD, items: 1, inputs: [call] };
    const edits = withoutAddress(plugin, [], [0], "Riley@Globex.example");
    const kept = { to: ["jamie@brightside.example"], cc: ["sam@acme.example"] };
    expect(editedInputs(plugin, edits)).toEqual([{ ...call, ...kept }]);
    expect({ to: call.to.filter(stillIn(edits[0]!)), cc: call.cc.filter(stillIn(edits[0]!)) }).toEqual(kept);
  });

  it("offers no edit of a text that isn't plain text", () => {
    expect(editLabel({ ...POST_CARD, inputs: [{ text: [{ type: "text", text: "Hi" }] }] })).toBeNull();
    expect(editLabel({ ...POST_CARD, inputs: [{}] })).toBe("Edit the post");
  });

  it("takes one address out of a single email's list, and edits a post's text", () => {
    const single = (input: Record<string, unknown>) =>
      ({ ...EMAIL_CARD, items: 1, inputs: [input], preview: { ...EMAIL_CARD.preview, paths: { to: "message.to", subject: "message.subject" } } }) as typeof EMAIL_CARD;
    const input = { message: { to: ["riley@globex.example", "jamie@brightside.example"], subject: "Hello" } };
    expect(editedInputs(single(input), [{ removed: ["jamie@brightside.example"] }])).toEqual([{ message: { to: ["riley@globex.example"], subject: "Hello" } }]);
    expect(editedInputs(single({ message: { to: "riley@globex.example, jamie@brightside.example" } }), [{ removed: ["jamie@brightside.example"] }])).toEqual([
      { message: { to: "riley@globex.example" } },
    ]);
    const copied = { to: "riley@globex.example", cc: { email: "sam@acme.example" }, subject: "Hi", text: "Hello" };
    expect(editedInputs({ ...EMAIL_CARD, items: 1, inputs: [copied] }, [{ removed: ["sam@acme.example"] }])).toEqual([{ ...copied, cc: undefined }]);
    expect(editedInputs(POST_CARD, [{ text: "New" }])).toEqual([{ ...POST_CARD.inputs![0], text: "New" }]);
    expect(hasEdits(POST_CARD, [{ text: "New" }])).toBe(true);
  });
});

describe("the four rules (contracts/plugins.md, \"Rules\")", () => {
  it("names each, and says what it does in each mode", () => {
    expect(["allowed", "needs_approval", "ask", "off"].map((rule) => ruleLabel(rule as never))).toEqual(["Runs", "Needs approval", "Asks first", "Off"]);
    expect(ruleHint("needs_approval")).toBe("Asks before each use, except in Auto mode");
    expect(ruleHint("ask")).toBe("Asks before each use, even in Auto mode");
  });
});
