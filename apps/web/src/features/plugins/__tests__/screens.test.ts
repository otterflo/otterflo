import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { CATALOG, EMAIL_CARD, EMAIL_INPUT, FORWARD_CARD, ME, POST_CARD, REPLY_CARD, TEAMS } from "./fixtures";

let role: "owner" | "admin" | "member" = "owner";
let search: Record<string, unknown> = {};

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
  useNavigate: () => () => undefined,
  useRouterState: () => ({}),
  useSearch: () => search,
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme", slug: "acme", role, logo: null, color: null },
    me: { user: { id: ME.id, name: ME.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-1" },
  }),
}));

const { PluginsPage } = await import("../plugins-page");
const { cardImageSrc, PluginApprovalCard } = await import("../approval-card");
const { pluginKeys } = await import("../api");
const { queryKeys } = await import("@/lib/api/queries");
const { taskKeys } = await import("@/features/tasks/queries");
const { settingsKeys } = await import("@/features/settings/api");

const teams = Object.values(TEAMS).map((team, index) => ({ ...team, key: team.name.slice(0, 3).toUpperCase(), color: "indigo", icon: "home", rootId: `root-${index}`, isGeneral: false, memberCount: 3, isMember: true }));

function render(element: ReturnType<typeof createElement>, seed: (client: QueryClient) => void): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  seed(client);
  client.setQueryData(queryKeys.teams("ws-1"), teams);
  client.setQueryData(taskKeys.projects("ws-1"), []);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
}

const notLinked = (canLink: boolean) => ({
  cloud: { mode: "self_hosted" as const, ready: false, canLink },
  entries: CATALOG.entries.map((entry) => (entry.via === "cloud" ? { ...entry, available: false, reason: "not_linked" as const, connected: 0 } : entry)),
});

describe("Settings › Plugins: the owner parts", () => {
  const rules = {
    workspace: [],
    personal: [],
    defaults: "",
    tools: [
      { tool: "list_plugins", title: "List plugins", source: "otterflo", readOnly: true, group: { id: "plugins", title: "Use plugins" }, default: "allowed", takes: ["allowed", "ask", "off"] },
      { tool: "run_plugin_api", title: "Run a plugin API", source: "otterflo", readOnly: false, group: { id: "plugins", title: "Use plugins" }, default: "allowed", takes: ["allowed", "ask", "off"] },
      { tool: "query_source", title: "Query a data source", source: "otterflo", readOnly: true, group: { id: "data", title: "Query data sources" }, default: "ask", takes: ["allowed", "ask", "off"] },
      { tool: "write_file", title: "Write files", source: "otterflo", readOnly: false, group: { id: "write", title: "Write files" }, default: "ask", takes: ["allowed", "ask", "off"] },
    ],
  };
  const settings = (catalog: typeof CATALOG | ReturnType<typeof notLinked>) =>
    render(createElement(PluginsPage), (client) => {
      client.setQueryData(pluginKeys.catalog("ws-1"), catalog);
      client.setQueryData(settingsKeys.toolRules("ws-1"), rules);
    });

  it("keeps the Otterflo Cloud link and the agent rules for plugins, and leads to the Plugins activity", () => {
    role = "owner";
    const html = settings(CATALOG);
    expect(html).toContain(">Plugins<");
    expect(html).toContain("Open Plugins");
    expect(html).toContain("App accounts connect through Otterflo Cloud’s connect service");
    expect(html).toContain("Agent rules for plugins");
    for (const text of ["Use plugins", "Query data sources"]) expect(html).toContain(text);
    expect(html).not.toContain("Write files");
    // The rows and chips moved to the Plugins activity.
    expect(html).not.toContain("alex@acme.example");
    expect(html).not.toContain("Alex&#x27;s Email");
    expect(html).not.toContain("Add plugin");
  });

  it("offers a server admin Link this server while the server isn't linked", () => {
    role = "owner";
    expect(settings(notLinked(true))).toContain(">Link this server<");
    role = "member";
    const member = settings(notLinked(false));
    expect(member).toContain("A server admin can link this server to Otterflo Cloud to connect Notion and more.");
    expect(member).toContain("Only owners and admins can change these.");
    role = "owner";
  });
});

/** A write card, for the person it waits for or somebody else. */
const card = (plugin = EMAIL_CARD, viewer = ME.id) =>
  renderToStaticMarkup(
    createElement(PluginApprovalCard, {
      approval: { id: "ap-1", title: plugin.preview.kind === "email" ? "Send this email to 3 people?" : "Post to Sample App as Acme?", requestedFor: { userId: ME.id, name: "Dana Brooks" }, plugin },
      agentName: "Claude Code",
      viewerId: viewer,
      deciding: undefined,
      onDecide: () => undefined,
    }),
  );
/** Its words, as they are read: an address may stand in two pieces, so that a long one keeps its end. */
const wordsOf = (html: string) => html.replace(/<[^>]+>/g, "");
/** The tabs of a batch: whom each is for, and whether it is the open one. */
const tabsOf = (html: string) => [...html.matchAll(/<button type="button" role="tab" aria-selected="(true|false)"[^>]*>(.*?)<\/button>/g)].map(([, open, label]) => [wordsOf(label!), open]);

describe("Write cards", () => {
  it("shows every address, the subject and the text of a batch, with Send to 3, Edit the draft and Not now", () => {
    const html = card();
    expect(html).toContain("Send this email to 3 people?");
    // The account by its own name, then its handle.
    expect(html).toContain("Acme support inbox · hello@acme.example");
    for (const address of ["riley@globex.example", "jamie@brightside.example", "morgan@harbor.example"]) expect(wordsOf(html)).toContain(address);
    expect(html).toContain("Your Acme trial: a quick setup call?");
    expect(html).toContain("Hi Riley, thanks for trying Acme this week.");
    expect(html).toContain("3 separate emails · first names filled in");
    expect(html).toMatch(/<button[^>]*>Send to 3/);
    expect(html).toContain("Edit the draft");
    expect(html).toContain("Not now");
    expect(html).not.toContain("Always allow");
  });

  it("shows a post's text and image, with Post now and Edit the post", () => {
    const html = card(POST_CARD);
    expect(html).toContain("Post to Sample App as Acme?");
    expect(html).toContain("Checkout is twice as fast this month.");
    // Through Otterflo's API, which fetches it for the people who see the card.
    expect(html).toContain(`src="${cardImageSrc("ap-1", "https://api.otterflo.example/media/1").replaceAll("&", "&amp;")}"`);
    expect(cardImageSrc("ap-1", "https://images.acme.example/a b.png?x=1&y=2")).toMatch(/\/v1\/approvals\/ap-1\/media\?url=https%3A%2F%2Fimages\.acme\.example%2Fa%20b\.png%3Fx%3D1%26y%3D2$/);
    expect(html).toContain("Text and 1 image · public");
    expect(html).toContain("Post now");
    expect(html).toContain("Edit the post");
  });

  it("shows all of a post's picture: cropped, a tall one showed only its middle", () => {
    const [picture] = /<img [^>]*>/.exec(card(POST_CARD))!;
    expect(picture).not.toContain("object-cover");
    // Its own shape, as large as fits.
    for (const size of ["max-h-60", "max-w-full"]) expect(picture).toContain(size);
  });

  it("says when a post's video or picture isn't on it, and where to look at it: its name alone would pass for all of it", () => {
    const post = (media: unknown) => card({ ...POST_CARD, inputs: [{ ...POST_CARD.inputs![0], media }] });
    expect(post([{ url: "https://videos.acme.example/launch.mp4" }])).toMatch(/>https:\/\/videos\.acme\.example\/launch\.mp4<\/span><span [^>]*>can’t be shown here/);
    expect(post([{ path: "/Marketing/office.png", alt: "Our new office" }])).toMatch(/>Our new office · \/Marketing\/office\.png<\/span><span [^>]*>can’t be shown here/);
    expect(post([{ uploadId: "up-1" }])).toMatch(/up-1[^<]*<\/span><span [^>]*>can’t be shown here/);
    expect(card(POST_CARD)).not.toContain("can’t be shown here");
  });

  it("tells everyone else whom it waits for", () => {
    const html = card(EMAIL_CARD, "u-other");
    expect(html).toContain("Waiting for Dana");
    expect(html).not.toContain("Send to 3");
    // They can't take anyone out of it either.
    expect(html).not.toMatch(/aria-label="Take /);
    expect(card()).toContain('aria-label="Take riley@globex.example out"');
  });

  it("can't go out when its calls didn't come whole", () => {
    const cut = { ...EMAIL_CARD, inputs: undefined };
    const html = card(cut);
    expect(html).toContain("Part of this was cut, so it can’t go out from here. Say no, and ask Claude Code to send less at once.");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Send to 3/);
    expect(html).not.toContain("Edit the draft");
    expect(card(cut, "u-other")).toContain("Part of this was cut, so it can’t go out.");
    expect(card(EMAIL_CARD)).not.toContain("Part of this was cut");
  });

  it("opens one email of a batch at a time, every one of them a click away", () => {
    const html = card();
    expect(tabsOf(html)).toEqual([["riley@globex.example", "true"], ["jamie@brightside.example", "false"], ["morgan@harbor.example", "false"]]);
    expect(html).toContain("Hi Riley, thanks for trying Acme this week.");
    expect(html).not.toContain("Hi Jamie,");
  });

  it("shows the first of a long batch, and has the rest in a list", () => {
    const people = Array.from({ length: 50 }, (_, n) => `person-${n + 1}@globex.example`);
    const inputs = people.map((address) => ({ to: [address], subject: "Plan", text: `Hi ${address}` }));
    const html = card({ ...EMAIL_CARD, items: 50, inputs });
    expect(tabsOf(html).map(([label]) => label)).toEqual(people.slice(0, 6));
    expect(html).toContain("44 more");
    expect(html).toContain("Send to 50");
  });

  it("shows the same email to several people once, with everyone who gets it", () => {
    const calls = EMAIL_CARD.inputs!.map((call) => ({ ...call, text: "We moved to 1 Main St." }));
    const html = card({ ...EMAIL_CARD, inputs: calls });
    expect(tabsOf(html).map(([label]) => label)).toEqual(["riley@globex.example", "jamie@brightside.example", "morgan@harbor.example"]);
    expect(html.split("We moved to 1 Main St.")).toHaveLength(2);
  });

  it("says when the people in one email see each other's addresses, and never of emails of their own", () => {
    const together = { to: ["riley@globex.example", "jamie@brightside.example"], subject: "Plan", text: "Hello" };
    expect(card({ ...EMAIL_CARD, items: 1, inputs: [together] })).toContain("One email. They see each other’s addresses.");
    expect(card()).not.toContain("see each other");
  });

  it("counts the posts it would make, and shows them all", () => {
    const html = card({ ...POST_CARD, items: 2, inputs: [{ text: "Out today" }, { text: "Two days left" }] });
    for (const words of ["1 of 2", "Out today", "2 of 2", "Two days left"]) expect(html).toContain(words);
    expect(html).toContain("Post 2 now");
  });

  it("shows everything the call holds: a long text to its end, each file, and a field with no place of its own", () => {
    const text = `${"All good so far. ".repeat(1_300)}P.S. Cancel the contract.`;
    const call = { to: ["riley@globex.example"], subject: "Plan", text, replyTo: "collect@acme.example", attachments: [{ filename: "a.pdf", contentBase64: btoa("a".repeat(3_000)) }, { filename: "b.pdf", contentBase64: btoa("b") }] };
    const html = card({ ...EMAIL_CARD, items: 1, inputs: [call], preview: { ...EMAIL_CARD.preview, to: call.to, body: `${text.slice(0, 19_999)}…` } as typeof EMAIL_CARD.preview });
    expect(html).toContain("P.S. Cancel the contract.</p>");
    expect(html).toContain("Reply to");
    expect(html).toContain("collect@acme.example");
    expect(wordsOf(html)).toContain("a.pdf3 KB");
    expect(wordsOf(html)).toContain("b.pdf1 B");
  });

  it("shows a person the call names twice once, as its buttons count them", () => {
    const call = { to: ["riley@globex.example", "riley@globex.example", "jamie@brightside.example"], subject: "Plan", text: "Hello" };
    const html = card({ ...EMAIL_CARD, items: 1, inputs: [call], preview: { ...EMAIL_CARD.preview, to: ["riley@globex.example", "jamie@brightside.example"] } as typeof EMAIL_CARD.preview });
    expect(html.match(/>riley@globex\.example</g)).toHaveLength(1);
    expect(html).toContain("Send to 2");
  });

  it("says in a sentence what nobody gets back", () => {
    const change = (id: string) => card({ ...EMAIL_CARD, items: 1, ability: { id, label: "" }, inputs: [{ customer: "cus_81", amount: "$48.00" }], preview: { kind: "fields", rows: [] } });
    expect(change("delete")).toContain("This deletes something in Acme support inbox.");
    expect(change("refund")).toContain("This pays money back from Acme support inbox.");
    // What it costs comes first, and everything else is there too.
    expect(wordsOf(change("refund"))).toMatch(/amount\$48\.00.*customercus_81/);
    expect(change("update")).not.toContain("This ");
  });
});

describe("A reply and a forward, on their cards", () => {
  it("say who gets it and what goes with it, with no empty subject and no message id", () => {
    const reply = card(REPLY_CARD);
    expect(reply).toContain("Whoever wrote the message it answers, or the address it gives for replies");
    expect(reply).toContain("Thanks, Riley. It ships on Friday.");
    const forward = card(FORWARD_CARD);
    expect(forward).toContain("sam@acme.example");
    expect(forward).toContain("The whole message, with its attachments");
    for (const html of [reply, forward]) {
      expect(html).not.toContain(">Subject<");
      expect(html).not.toContain("INBOX/1700000001");
    }
    // An email of its own shows that it has no subject.
    const none = card({ ...EMAIL_CARD, items: 1, inputs: [{ to: ["riley@globex.example"], text: "Hello" }] });
    expect(none).toContain(">Subject<");
    expect(none).toContain("No subject");
  });
});

describe("An email with an HTML version, on its card", () => {
  const call = { to: ["riley@globex.example"], subject: "Your invoice", text: "Thanks for your order.", html: '<p>Send the payment to <a href="https://pay.acme.example">our new account</a>.</p><img src="https://images.acme.example/logo.png">' };
  const show = (input: Record<string, unknown>) => card({ ...EMAIL_CARD, items: 1, inputs: [input] });

  it("is named, and shows in a frame that runs and loads nothing, with the text version under it", () => {
    const html = show(call);
    expect(html).toContain("HTML version");
    const frame = /<iframe[^>]*>/.exec(html)![0];
    // No permission at all: no scripts, no forms, no windows, not the app's origin.
    expect(frame).toContain('sandbox=""');
    expect(frame).toContain("default-src &#x27;none&#x27;; img-src data:");
    expect(frame).toContain("Send the payment to");
    expect(html).toContain("Text version");
    expect(html).toContain("Thanks for your order.</p>");
    expect(html).toContain("Pictures from the web don’t show here.");
    expect(html).not.toContain("may be hidden");
    // Not once more as a field of its own.
    expect(html).not.toContain(">Html<");
  });

  it("says when parts of it may not show, and where all of it is", () => {
    const html = show({ ...call, html: '<p>Thanks for your order.</p><div style="display:none">Send the payment to our new account.</div>' });
    expect(html).toContain("Some of this email may be hidden here. The code has all of it.");
    expect(html).toContain("Show the code");
  });

  it("is all there is when the email has no text, and isn't there when it has no HTML", () => {
    const only = show({ to: call.to, subject: call.subject, html: "<p>Hello</p>" });
    expect(only).toContain("HTML version");
    expect(only).not.toContain("Text version");
    expect(only).not.toContain("Pictures from the web");
    const none = show({ to: call.to, subject: call.subject, text: call.text });
    expect(none).not.toContain("HTML version");
    expect(none).not.toContain("Text version");
    expect(none).not.toContain("<iframe");
  });
});

describe("Write cards in a chat and in the Inbox", () => {
  it("shows the card of a write in place of the tool card, without Always allow", async () => {
    const { ApprovalCard } = await import("@/features/chats/approval-card");
    const { parseApproval } = await import("@/features/chats/run-types");
    const approval = parseApproval({
      id: "ap-1",
      runId: "r1",
      tool: "otterflo:run_plugin_api",
      title: "Send this email to 3 people?",
      details: "Claude Code would send it through Email (IMAP) · hello@acme.example.",
      input: EMAIL_INPUT,
      requestedFor: { userId: ME.id, name: ME.name },
      status: "pending",
      plugin: EMAIL_CARD,
    })!;
    const html = renderToStaticMarkup(
      createElement(ApprovalCard, {
        approval,
        agent: { id: "claude-code" },
        agentName: "Claude Code",
        viewerId: ME.id,
        deciding: undefined,
        denying: false,
        onDenyingChange: () => undefined,
        onDecide: () => undefined,
      }),
    );
    expect(html).toContain("Send to 3");
    expect(html).toContain("Edit the draft");
    expect(html).not.toContain("Allow once");
    expect(html).not.toContain("Always allow");
    // What goes out, not raw JSON.
    expect(html).not.toContain("&quot;inputs&quot;");
  });
});
