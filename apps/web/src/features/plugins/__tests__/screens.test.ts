import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { Source } from "@/features/sources/api";
import { ACTIVITY, ASKED, CATALOG, EMAIL_CARD, EMAIL_INPUT, FORWARD_CARD, HELLO_ACCOUNT, LATELY, ME, PLUGINS, POST_CARD, REPLY_CARD, TEAMS } from "./fixtures";

let role: "owner" | "admin" | "member" = "owner";
let search: Record<string, unknown> = {};
const databaseId = "d945f448-6f53-43f4-af5b-f8a05d0c4840";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
  useNavigate: () => () => undefined,
  useRouterState: () => ({}),
  useParams: () => ({ source: databaseId }),
  useSearch: () => search,
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme", slug: "acme", role, logo: null, color: null },
    me: { user: { id: ME.id, name: ME.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-1" },
  }),
}));

const { PluginsHomePage } = await import("../home-page");
const { PluginsPage } = await import("../plugins-page");
const { AccountSections } = await import("../account-page");
const { SourcePage } = await import("@/features/sources/source-page");
const { sourceKeys } = await import("@/features/sources/api");
const { cardImageSrc, PluginApprovalCard, PluginPreviewBody } = await import("../approval-card");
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

const COUNTS = { reads: 5, changes: 3, triggers: 0 };
const WITH_COUNTS = { ...CATALOG, entries: CATALOG.entries.map((entry) => ({ ...entry, counts: COUNTS })) };

const home = (catalog = WITH_COUNTS, plugins = PLUGINS, asked = ASKED) =>
  render(createElement(PluginsHomePage), (client) => {
    client.setQueryData(pluginKeys.list("ws-1"), plugins);
    client.setQueryData(pluginKeys.catalog("ws-1"), catalog);
    client.setQueryData(pluginKeys.activity("ws-1"), ACTIVITY);
    client.setQueryData(pluginKeys.asked("ws-1"), asked);
  });

const notLinked = (canLink: boolean) => ({
  cloud: { mode: "self_hosted" as const, ready: false, canLink },
  entries: WITH_COUNTS.entries.map((entry) => (entry.via === "cloud" ? { ...entry, available: false, reason: "not_linked" as const, connected: 0 } : entry)),
});

describe("The Plugins home (W142)", () => {
  it("identifies the connected database as a connection and keeps the Postgres logo in Browse", () => {
    role = "owner";
    search = {};
    const marks = home().match(/data-provider="postgres"[^>]*>.*?<\/svg>/g);
    expect(marks).toHaveLength(2);
    expect(marks?.[0]).toContain('data-kind="connection"');
    expect(marks?.[1]).not.toContain('data-kind="connection"');
  });

  it("shows what is connected, with who added it, its week and its newest item", () => {
    role = "owner";
    search = {};
    const html = home();
    expect(html).toContain(">Plugins<");
    expect(html).toContain('placeholder="Search plugins, reads and triggers"');
    expect(html).toContain("Agent rules");
    expect(html).toContain(">Connected<");
    for (const text of [
      "Alex&#x27;s Email",
      "Acme support inbox",
      "Email (IMAP) · alex@acme.example · only runs for Alex · Added by Dana Brooks",
      "Email (IMAP) · hello@acme.example · Support and Sales can use it · Added by Dana Brooks",
      "GitHub · 4 repos, 3 in Files",
    ]) {
      expect(html).toContain(text);
    }
    expect(html).toContain("10 in the last 7 days");
    expect(html).toContain("Sent a reply to riley@globex.example · Claude Code ·");
    expect(html).toContain("Nothing yet");
  });

  it("shows what agents asked for, how often and where, with Connect", () => {
    role = "owner";
    search = {};
    const html = home();
    expect(html).toContain("Agents asked for");
    expect(html).toContain("Asked 4×");
    expect(html).toContain("Spring launch notes · Claude Code for Sam Taylor");
    expect(home(WITH_COUNTS, PLUGINS, [])).not.toContain("Agents asked for");
  });

  it("shows the catalog by group, each row with what it reads, changes and starts, and Connect", () => {
    role = "owner";
    search = {};
    const html = home();
    expect(html).toContain(">Browse<");
    // Each row names its group.
    for (const title of ["Dev and chat", "Social", "Ads", "Commerce", "More"]) expect(html).toContain(`>${title}<`);
    expect(html).toContain('aria-label="5 reads, 3 changes, 0 triggers"');
    expect(html).toContain('aria-label="Connect Postgres"');
    expect(html).toContain('aria-label="Connect Notion"');
    expect(html).toContain('aria-label="Open GitHub"');
    expect(html).toContain(">prod database<");
    expect(html).toContain("Postgres · Read-only · in Customer data");
    // GitHub is connected: its page.
    expect(html).toContain(">Open<");
    expect(html).toContain("Email · 2 connected");
    expect(html).not.toContain("PrimaryAPI");
  });

  it("uses the plugin list for search results and keeps the actions scoped to each result", () => {
    role = "owner";
    search = { category: "all", q: "Postgres" };
    const matches = home();
    expect(matches.match(/data-slot="plugin-item"/g)).toHaveLength(1);
    expect(matches).toContain('aria-label="Connect Postgres"');
    expect(matches).not.toContain('aria-label="Open GitHub"');
    search = { category: "all", q: "no-match-here" };
    const empty = home();
    expect(empty).toContain("No matching plugins.");
    expect(empty).toContain("Clear search");
    expect(empty).not.toContain('data-slot="plugin-item"');
    search = {};
  });

  it("gives a member Ask an admin for what they can't connect (Q5), and a server admin the link while the server isn't linked (W132)", () => {
    role = "member";
    search = {};
    const member = home(notLinked(false), PLUGINS, []);
    expect(member).toContain("A server admin can link this server to Otterflo Cloud to connect Notion and more.");
    expect(member).toContain("Ask an admin");
    expect(member).toContain('aria-label="Ask an admin for Postgres"');
    expect(member).not.toContain('aria-label="Connect Postgres"');
    expect(member).not.toContain(">Link this server<");
    role = "owner";
    const admin = home(notLinked(true), PLUGINS, []);
    expect(admin).toContain("Link this server to Otterflo Cloud to connect Notion and more.");
    expect(admin).toContain(">Link this server<");
    expect(admin).toContain("Link first");
    expect(admin).not.toContain("Ask an admin");
  });

  it("shows one group of the catalog alone for a category", () => {
    role = "owner";
    search = { category: "email" };
    const html = home();
    expect(html).toContain(">Email<");
    expect(html).toContain("IMAP email");
    expect(html).not.toContain(">Connected<");
    expect(html).not.toContain("Agents asked for");
    expect(html).not.toContain("Sample Chat");
    search = {};
  });
});

describe("Database connections", () => {
  const database = (status: Source["status"]) => {
    const source: Source = {
      id: databaseId,
      name: "Store analytics",
      workspaceId: "ws-1",
      kind: "postgres",
      teamId: TEAMS.support.id,
      folder: { teamId: TEAMS.support.id, rootId: "root", name: "Support" },
      tables: 5,
      status,
      statusMessage: null,
      schemas: ["public"],
      enforcement: "checker",
      audience: { id: null, name: "Default" },
      checkedAt: null,
      createdBy: null,
      createdAt: "2026-01-01T12:00:00Z",
      updatedAt: "2026-01-01T12:00:00Z",
    };
    return render(createElement(SourcePage), (client) => client.setQueryData(sourceKeys.source(databaseId), source));
  };

  it("keeps the database warning separate from read-only access and hides admin tabs for members", () => {
    role = "member";
    search = {};
    const html = database("warning");
    expect(html).toContain('data-kind="connection"');
    expect(html).toContain("Store analytics");
    expect(html).toContain("Read-only");
    expect(html).toContain("Ready, with a warning");
    expect(html).toContain("Use in a chat");
    expect(html).not.toContain(">Masking<");
    expect(html).not.toContain(">Access<");
  });

  it("keeps management tabs available to owners without offering chat for a failed connection", () => {
    role = "owner";
    search = {};
    const html = database("refused");
    expect(html).toContain("Refused");
    expect(html).toContain(">Masking<");
    expect(html).toContain(">Access<");
    expect(html).not.toContain("Use in a chat");
  });
});

describe("Settings › Plugins: the owner parts (Q1)", () => {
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

describe("An account on its app's page (W142b, W122; one page since 2026-12-19)", () => {
  const RULES = createElement("section", { "data-rules": "" }, "What agents can do");
  const page = (account = HELLO_ACCOUNT, items = LATELY) =>
    render(createElement(AccountSections, { account, rules: RULES }), (client) => {
      client.setQueryData(pluginKeys.activity("ws-1", account.id), {
        pages: [{ plugins: [{ ...ACTIVITY.plugins[0]!, id: account.id }], items, next: null }],
        pageParams: [null],
      });
    });

  it("shows its name and facts, the page's rules for it, Lately, who can use it and Disconnect", () => {
    role = "owner";
    const html = page();
    // Its own name heads its part of the page, the account at the provider beside its provider.
    expect(html).toMatch(/>\s*Acme support inbox\s*<\/h2>/);
    expect(html).toContain("Email (IMAP) · hello@acme.example");
    expect(html).toContain("Connected");
    for (const text of ["Email (IMAP)", "Support and Sales can use it", "Every agent, same rules", "Added by Dana Brooks · Nov 20"]) expect(html).toContain(text);
    expect(html).toContain("Use in a chat");
    // P20: who can use it, beside Use in a chat.
    expect(html).toContain("Shared with the team");
    expect(html.indexOf("Shared with the team")).toBeLessThan(html.indexOf("Use in a chat"));
    // The rules come from the page, after the account's header and before Lately.
    // Its menu (Rename, Reconnect, Disconnect) beside Use in a chat; no stray text.
    expect(html).toContain('aria-label="More"');
    expect(html).not.toContain("canManage");
    expect(html.indexOf("data-rules")).toBeGreaterThan(html.indexOf("Use in a chat"));
    expect(html.indexOf("data-rules")).toBeLessThan(html.indexOf("10 this week"));
    expect(html).toContain("2 routines");
    expect(html).toContain("10 this week");
    expect(html).toContain("Sent a reply to riley@globex.example");
    expect(html).toContain("Send email and replies · Claude Code for Sam Taylor · task SUP-41");
    expect(html).toContain("Sam Taylor said yes");
    expect(html).toContain("Read email and attachments · Routine · Sort the support inbox");
    expect(html).toContain("Every folder");
    expect(html).toContain("Only the Leads folder");
    expect(html).toContain("Add a team or folder");
    expect(html).toContain("Marketing and Development can’t see it.");
    expect(html).toContain("Disconnect Acme support inbox");
    expect(html).toContain("Agents stop using it now. 2 routines that need it will pause.");
  });

  it("says an account whose provider's connector went needs reconnecting, and why it can't yet", () => {
    role = "owner";
    const message = "Otterflo Cloud changed how it connects Slack, so this sign-in ended. Reconnect Slack when it’s back in Plugins.";
    const gone = { ...HELLO_ACCOUNT, provider: "slack", providerName: "Slack", status: "needs_reconnect" as const, statusMessage: message };
    const html = render(createElement(AccountSections, { account: gone, rules: null }), (client) => {
      client.setQueryData(pluginKeys.catalog("ws-1"), CATALOG);
    });
    expect(html).toContain("Needs reconnecting");
    expect(html).toContain(message);
    expect(html).toContain("Slack isn’t available to connect right now.");
    // Not connected: no chat can use it now.
    expect(html).not.toContain("Use in a chat");
  });

  it("shows no Disconnect, and no way to change who can use it, to someone who can't manage it", () => {
    role = "member";
    const html = page({ ...HELLO_ACCOUNT, canManage: false }, []);
    expect(html).not.toContain("Disconnect Acme support inbox");
    expect(html).not.toContain("Add a team or folder");
    expect(html).toContain("No agent has used it yet.");
    // A member who didn't connect it can't take it: no picker.
    expect(html).not.toContain("Shared with the team");
    role = "owner";
  });

  it("shows Only me on your own account, and no picker on someone else's own (P20)", () => {
    role = "member";
    const mine = { ...HELLO_ACCOUNT, owner: { kind: "person" as const, userId: ME.id, name: ME.name }, usedBy: null, cantSee: null };
    expect(page(mine, [])).toContain("Only me");
    const theirs = { ...mine, owner: { kind: "person" as const, userId: "u-sam", name: "Sam Taylor" } };
    const html = page(theirs, []);
    expect(html).not.toContain("Only me");
    expect(html).not.toContain("Shared with the team");
    role = "owner";
  });
});

describe("Write cards (W125)", () => {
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

  it("shows every address, the subject and the text of a batch, with Send to 3, Edit the draft and Not now", () => {
    const html = card();
    expect(html).toContain("Send this email to 3 people?");
    // The account by its own name, then its handle.
    expect(html).toContain("Acme support inbox · hello@acme.example");
    for (const address of ["riley@globex.example", "jamie@brightside.example", "morgan@harbor.example"]) expect(html).toContain(address);
    expect(html).toContain("Your Acme trial: a quick setup call?");
    expect(html).toContain("Hi Riley, thanks for trying Acme this week.");
    expect(html).toContain("Rule: sending email asks a person");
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
    expect(picture).toMatch(/class="[^"]*max-h-60 max-w-full /);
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
  });

  it("can't go out when its calls didn't come whole", () => {
    const cut = { ...EMAIL_CARD, inputs: undefined };
    const html = card(cut);
    expect(html).toContain("Part of this was cut");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Send to 3/);
    expect(html).not.toContain("Edit the draft");
    // The Inbox, an approval's page and a group say so too, where Allow is off.
    const inbox = (mine: boolean) => renderToStaticMarkup(createElement(PluginPreviewBody, { plugin: cut, mine, agentName: "Claude Code" }));
    expect(inbox(true)).toContain("Part of this was cut, so it can’t go out from here. Say no, and ask Claude Code to send less at once.");
    expect(inbox(false)).toContain("Part of this was cut, so it can’t go out.");
    expect(card(EMAIL_CARD)).not.toContain("Part of this was cut");
  });

  it("opens one email of a batch at a time, every one of them a click away", () => {
    const html = card();
    expect(html).toContain("1 of 3");
    const pages = [...html.matchAll(/<button type="button" aria-pressed="(true|false)"[^>]*><span[^>]*>([^<]*)<\/span><\/button>/g)].map(([, open, label]) => [label, open]);
    expect(pages).toEqual([["riley@globex.example", "true"], ["jamie@brightside.example", "false"], ["morgan@harbor.example", "false"]]);
    // The Inbox has them too, with nothing to change.
    const inbox = renderToStaticMarkup(createElement(PluginPreviewBody, { plugin: EMAIL_CARD, mine: true, agentName: "Claude Code" }));
    expect(inbox).toContain("1 of 3");
    expect(inbox).toContain("jamie@brightside.example");
  });

  it("shows the same email to several people as one, with no pages", () => {
    const calls = EMAIL_CARD.inputs!.map((call) => ({ ...call, text: "We moved to 1 Main St." }));
    const html = card({ ...EMAIL_CARD, inputs: calls });
    expect(html).not.toContain("1 of 3");
    expect(html).not.toMatch(/aria-pressed="/);
    for (const address of ["riley@globex.example", "jamie@brightside.example", "morgan@harbor.example"]) expect(html).toContain(address);
    expect(html.split("We moved to 1 Main St.")).toHaveLength(2);
  });

  it("counts the posts it would make", () => {
    const html = card({ ...POST_CARD, items: 2, inputs: [{ text: "One" }, { text: "Two" }] });
    expect(html).toContain("1 of 2");
    expect(html).toContain("Post 2 now");
  });

  it("shows everything the call holds: a long text to its end, each file, and a field with no place of its own", () => {
    const text = `${"All good so far. ".repeat(1_300)}P.S. Cancel the contract.`;
    const call = { to: ["riley@globex.example"], subject: "Plan", text, replyTo: "collect@acme.example", attachments: [{ filename: "a.pdf", contentBase64: btoa("a".repeat(3_000)) }, { filename: "b.pdf", contentBase64: btoa("b") }] };
    const html = card({ ...EMAIL_CARD, items: 1, inputs: [call], preview: { ...EMAIL_CARD.preview, to: call.to, body: `${text.slice(0, 19_999)}…` } as typeof EMAIL_CARD.preview });
    expect(html).toContain("P.S. Cancel the contract.</p>");
    expect(html).toContain("Reply to");
    expect(html).toContain("collect@acme.example");
    expect(html).toContain("2 attachments · a.pdf (3 KB) · b.pdf (1 B)");
  });

  it("shows a person the call names twice once, as its buttons count them", () => {
    const call = { to: ["riley@globex.example", "riley@globex.example", "jamie@brightside.example"], subject: "Plan", text: "Hello" };
    const html = card({ ...EMAIL_CARD, items: 1, inputs: [call], preview: { ...EMAIL_CARD.preview, to: ["riley@globex.example", "jamie@brightside.example"] } as typeof EMAIL_CARD.preview });
    expect(html.match(/>riley@globex\.example</g)).toHaveLength(1);
    expect(html).toContain("Send to 2");
  });
});

describe("A reply and a forward, on their cards", () => {
  const show = (plugin: typeof REPLY_CARD) => renderToStaticMarkup(createElement(PluginPreviewBody, { plugin, mine: true, agentName: "Claude Code" }));

  it("say who gets it and what goes with it, with no empty subject and no message id", () => {
    const reply = show(REPLY_CARD);
    expect(reply).toContain("Whoever wrote the message it answers, or the address it gives for replies");
    expect(reply).toContain("Thanks, Riley. It ships on Friday.");
    const forward = show(FORWARD_CARD);
    expect(forward).toContain("sam@acme.example");
    expect(forward).toContain("The whole message, with its attachments");
    for (const html of [reply, forward]) {
      expect(html).not.toContain(">Subject<");
      expect(html).not.toContain("INBOX/1700000001");
    }
    // An email of its own shows that it has no subject.
    expect(show({ ...EMAIL_CARD, items: 1, inputs: [{ to: ["riley@globex.example"], text: "Hello" }] })).toContain(">Subject<");
  });
});

describe("An email with an HTML version, on its card", () => {
  const call = { to: ["riley@globex.example"], subject: "Your invoice", text: "Thanks for your order.", html: '<p>Send the payment to <a href="https://pay.acme.example">our new account</a>.</p><img src="https://images.acme.example/logo.png">' };
  const show = (input: Record<string, unknown>) =>
    renderToStaticMarkup(createElement(PluginPreviewBody, { plugin: { ...EMAIL_CARD, items: 1, inputs: [input] }, mine: true, agentName: "Claude Code" }));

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
  it("shows W125's card in place of the tool card, without Always allow", async () => {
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
  });

  it("shows what goes out, not raw JSON, where a list keeps its own buttons", async () => {
    const { ApprovalInput } = await import("@/features/chats/approval-input");
    const html = renderToStaticMarkup(
      createElement(ApprovalInput, { approval: { tool: "otterflo:run_plugin_api", input: EMAIL_INPUT, details: "", plugin: EMAIL_CARD }, agentName: "Claude Code", mine: true }),
    );
    expect(html).toContain("riley@globex.example");
    expect(html).toContain("Rule: sending email asks a person");
    expect(html).not.toContain("&quot;inputs&quot;");
  });
});
