import { describe, expect, it } from "vitest";
import {
  accountFacts,
  actionOutcome,
  actionPlace,
  addableEntries,
  canOpen,
  cantSeeLine,
  cardCalls,
  connectAction,
  disconnectLine,
  editedInputs,
  editLabel,
  folderLine,
  groupCount,
  hasEdits,
  personalize,
  pluginSections,
  reconnectBlock,
  rowSubtitle,
  rowTitle,
  ruleHint,
  ruleLabel,
  ruleSummary,
  sendLabel,
  statusNote,
  teamList,
  usedByLine,
} from "../format";
import { ACTIONS, ALEX_MAIL, CATALOG, EMAIL_CARD, EMAIL_INPUT, GITHUB, HELLO_ACCOUNT, HELLO_MAIL, NOTION, ME, PLUGINS, POST_CARD, POSTGRES } from "./fixtures";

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
    expect(sendLabel(POST_CARD)).toBe("Post now");
    expect(sendLabel({ ...POST_CARD, preview: { kind: "fields", rows: [] } })).toBe("Allow");
    expect(editLabel(EMAIL_CARD)).toBe("Edit the draft");
    expect(editLabel(POST_CARD)).toBe("Edit the post");
    expect(editLabel({ ...POST_CARD, editable: false })).toBeNull();
  });

  it("reads a batch's calls, one call's input, or run_plugin_api's own input", () => {
    expect(cardCalls(EMAIL_INPUT, 3)).toHaveLength(3);
    expect(cardCalls({ api: "sample-app.create_post", input: { text: "Hi" } }, 1)).toEqual([{ text: "Hi" }]);
    expect(cardCalls({ text: "Hi" }, 1)).toEqual([{ text: "Hi" }]);
  });

  it("keeps each person's name when the first email's text is edited", () => {
    const first = "Hi Riley, thanks for trying Acme.";
    expect(personalize("Hi Riley, thanks for trying Acme this week!", first, "Hi Jamie, thanks for trying Acme.")).toBe("Hi Jamie, thanks for trying Acme this week!");
    expect(personalize("Hello there, thanks.", first, "Hi Jamie, thanks for trying Acme.")).toBe("Hello there, thanks.");
    expect(personalize("Same for all", "Same", "Same")).toBe("Same for all");
    expect(personalize("Hi Sam, see you.", "Hi Sam, hello.", "Hi Sara, hello.")).toBe("Hi Sara, see you.");
  });

  it("sends the edited calls in order, with null for a person taken out", () => {
    const edits = { subject: "Your Acme trial: a 15-minute call?", body: EMAIL_CARD.preview.kind === "email" ? EMAIL_CARD.preview.body.replace("Want 15", "Want 20") : "", removed: ["morgan@harbor.example"] };
    const inputs = editedInputs(EMAIL_CARD, EMAIL_INPUT, edits);
    expect(inputs).toHaveLength(3);
    expect(inputs[0]).toEqual({ to: ["riley@globex.example"], subject: "Your Acme trial: a 15-minute call?", text: expect.stringMatching(/^Hi Riley, .*Want 20 minutes/) });
    expect(inputs[1]).toEqual({ to: ["jamie@brightside.example"], subject: "Your Acme trial: a 15-minute call?", text: expect.stringMatching(/^Hi Jamie, .*Want 20 minutes/) });
    expect(inputs[2]).toBeNull();
    expect(hasEdits(EMAIL_CARD, edits)).toBe(true);
    expect(hasEdits(EMAIL_CARD, { subject: EMAIL_CARD.preview.kind === "email" ? EMAIL_CARD.preview.subject : "" })).toBe(false);
  });

  it("takes one address out of a single email's list, and edits a post's text", () => {
    const single = { ...EMAIL_CARD, items: 1, preview: { ...EMAIL_CARD.preview, paths: { to: "message.to", subject: "message.subject" } } } as typeof EMAIL_CARD;
    const input = { message: { to: ["riley@globex.example", "jamie@brightside.example"], subject: "Hello" } };
    expect(editedInputs(single, input, { removed: ["jamie@brightside.example"] })).toEqual([{ message: { to: ["riley@globex.example"], subject: "Hello" } }]);
    expect(editedInputs(single, { message: { to: "riley@globex.example, jamie@brightside.example" } }, { removed: ["jamie@brightside.example"] })).toEqual([
      { message: { to: "riley@globex.example" } },
    ]);
    expect(editedInputs(POST_CARD, { api: "sample-app.create_post", input: { text: "Old" } }, { text: "New" })).toEqual([{ text: "New" }]);
    expect(hasEdits(POST_CARD, { text: "New" })).toBe(true);
  });
});

describe("the four rules (contracts/plugins.md, \"Rules\")", () => {
  it("names each, and says what it does in each mode", () => {
    expect(["allowed", "needs_approval", "ask", "off"].map((rule) => ruleLabel(rule as never))).toEqual(["Runs", "Needs approval", "Asks first", "Off"]);
    expect(ruleHint("needs_approval")).toBe("Asks before each use, except in Auto mode");
    expect(ruleHint("ask")).toBe("Asks before each use, even in Auto mode");
  });
});
