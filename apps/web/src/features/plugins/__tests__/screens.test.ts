import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { ACTIONS, CATALOG, EMAIL_CARD, EMAIL_INPUT, HELLO_ACCOUNT, LINK_CONNECTED, LINK_NONE, ME, PLUGINS, POST_CARD, TEAMS } from "./fixtures";

let role: "owner" | "admin" | "member" = "owner";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
  useNavigate: () => () => undefined,
  useRouterState: () => ({}),
  useParams: () => ({}),
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme", slug: "acme", role, logo: null, color: null },
    me: { user: { id: ME.id, name: ME.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-1" },
  }),
}));

const { PluginsPage } = await import("../plugins-page");
const { AccountView } = await import("../account-page");
const { cardImageSrc, PluginApprovalCard } = await import("../approval-card");
const { appRows } = await import("../primaryapi-card");
const { pluginKeys } = await import("../api");
const { queryKeys } = await import("@/lib/api/queries");
const { taskKeys } = await import("@/features/tasks/queries");

const teams = Object.values(TEAMS).map((team, index) => ({ ...team, key: team.name.slice(0, 3).toUpperCase(), color: "indigo", icon: "home", rootId: `root-${index}`, isGeneral: false, memberCount: 3, isMember: true }));

function render(element: ReturnType<typeof createElement>, seed: (client: QueryClient) => void): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  seed(client);
  client.setQueryData(queryKeys.teams("ws-1"), teams);
  client.setQueryData(taskKeys.projects("ws-1"), []);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
}

const page = (link: typeof LINK_NONE | null, catalog = CATALOG, plugins = PLUGINS) =>
  render(createElement(PluginsPage), (client) => {
    client.setQueryData(pluginKeys.list("ws-1"), plugins);
    client.setQueryData(pluginKeys.catalog("ws-1"), catalog);
    client.setQueryData(pluginKeys.primaryApi("ws-1"), link ?? { mode: "deployment", status: "connected", host: null, key: null, account: null, apps: null, redirectBase: null, links: null });
  });

describe("Settings › Plugins (W120)", () => {
  it("shows the grouped rows with whose each is, their rules, and each group's Connect chips", () => {
    role = "owner";
    const html = page(null);
    expect(html).toContain(">Plugins<");
    expect(html).toContain("Accounts Acme’s agents can use, each with its own access.");
    expect(html).toContain("Add plugin");
    for (const text of ["Reads run on their own", "Changes ask a person first", "Yours only run for you", "Shared ones pick their folders", "Agent rules"]) expect(html).toContain(text);
    for (const text of ["Email", "2 connected", "alex@acme.example", "Gmail · only runs for Alex", "Yours", "Gmail · Support and Sales can use it", "Reads run · sending asks"]) expect(html).toContain(text);
    expect(html).toContain("GitHub · 4 repos, 3 in Files");
    expect(html).toContain("prod database · in Customer data · through Alex’s Mac");
    expect(html).toContain("Read-only");
    expect(html).toContain('aria-label="Connect Microsoft email"');
    expect(html).toContain("Spend changes always ask");
    // Cloud never says PrimaryAPI (default 3).
    expect(html).not.toContain("PrimaryAPI");
    expect(html).not.toContain("Connections");
  });

  it("gives a member Connect chips only for their own accounts", () => {
    role = "member";
    const html = page(null, { ...CATALOG, entries: CATALOG.entries.map((entry) => ({ ...entry, connected: 0 })) });
    expect(html).toContain('aria-label="Connect Discord"');
    expect(html).not.toContain('aria-label="Connect GitHub"');
    expect(html).not.toContain('aria-label="Connect Postgres"');
    role = "owner";
  });

  it("asks an owner of a self-hosted server for a PrimaryAPI key, with what it opens (W124a)", () => {
    role = "owner";
    const waiting = { primaryapi: { mode: "workspace" as const, ready: false }, entries: CATALOG.entries.map((entry) => (entry.via === "primaryapi" ? { ...entry, available: false, reason: "needs_key" as const, connected: 0 } : { ...entry, connected: 0 })) };
    const html = page(LINK_NONE, waiting, []);
    expect(html).toContain("Self-hosted · otterflo.acme.example");
    expect(html).toContain("Power plugins with PrimaryAPI");
    expect(html).toContain("PrimaryAPI key");
    expect(html).toContain("Save key");
    expect(html).toContain("Get a key at primaryapi.com");
    expect(html).toContain("Ready when the key is in");
    expect(html).toContain("IMAP email works without a key");
    expect(html).toContain("Postgres works without a key");
    expect(html).not.toContain("Add plugin");
    // An admin sees what waits for the key, not the key's form.
    role = "admin";
    expect(page(LINK_NONE, waiting, [])).not.toContain("Save key");
    role = "owner";
  });

  it("shows the key, the plan, the balance and the workspace's own apps once the key is in (W124b)", () => {
    role = "owner";
    const html = page(LINK_CONNECTED, { ...CATALOG, primaryapi: { mode: "workspace", ready: true } });
    expect(html).toContain("Powered by PrimaryAPI");
    expect(html).toContain("pa_live_…8f2c");
    expect(html).toContain("added by Alex Morgan on Nov 27");
    expect(html).toContain("48,200");
    expect(html).toContain("6,940");
    expect(html).toContain("Your own OAuth apps");
    expect(html).toContain("Acme Agents");
    expect(html).toContain("Custom · Active");
    expect(html).toContain("Draft · Untested");
    expect(html).toContain("Google and 2 more");
    expect(html).toContain("https://otterflo.acme.example/oauth");
    expect(html).toContain("…/oauth/github/callback");
    expect(html).toContain("All 9 kinds of account can connect now, same list as Otterflo cloud.");
    expect(html).toContain("hello@acme.example");
  });

  it("groups the apps: the workspace's own and drafts one row each, the managed ones in one", () => {
    expect(appRows(LINK_CONNECTED.apps!).map((row) => [row.name, row.line, row.state])).toEqual([
      ["GitHub", "Your app · Acme Agents", "yours"],
      ["Slack", "Plugin Connector until your draft passes a test", "draft"],
      ["Google and 2 more", "Plugin Connector", "managed"],
    ]);
  });
});

describe("An account (W122)", () => {
  it("shows its header, rules, who can use it, recent actions and Disconnect", () => {
    role = "owner";
    const html = render(createElement(AccountView, { account: HELLO_ACCOUNT }), (client) => {
      client.setQueryData([...pluginKeys.actions(HELLO_ACCOUNT.id), 5], ACTIONS);
    });
    expect(html).toContain("hello@acme.example");
    expect(html).toContain("Connected");
    expect(html).toContain("Gmail · Acme’s · added by Dana Brooks on Nov 20");
    expect(html).toContain("Reconnect");
    for (const text of ["Reads run on their own", "Sending asks a person", "2 teams use it"]) expect(html).toContain(text);
    for (const text of ["Read email and attachments", "Write drafts", "Send email and replies", "Archive, label and move", "Delete email", "Runs", "Asks first", "Off"]) expect(html).toContain(text);
    expect(html).toContain("Every folder");
    expect(html).toContain("Only the Leads folder");
    expect(html).toContain("Add a team or folder");
    expect(html).toContain("Marketing and Development can’t see it.");
    expect(html).toContain("Sent a reply to riley@northwind.example");
    expect(html).toContain("Claude Code for Sam · task SUP-41");
    expect(html).toContain("Sam Taylor said yes");
    expect(html).toContain("Routine · Sort the support inbox");
    expect(html).toContain("Disconnect hello@acme.example");
    expect(html).toContain("Agents stop using it now. 2 routines that need it will pause.");
  });

  it("shows the rules without menus, and no Reconnect or Disconnect, to someone who can't manage it", () => {
    const html = render(createElement(AccountView, { account: { ...HELLO_ACCOUNT, canManage: false } }), (client) => {
      client.setQueryData([...pluginKeys.actions(HELLO_ACCOUNT.id), 5], []);
    });
    expect(html).not.toContain("Reconnect");
    expect(html).not.toContain("Disconnect hello@acme.example");
    expect(html).not.toContain("Add a team or folder");
    expect(html).toContain("No agent has used it yet.");
  });
});

describe("Write cards (W125)", () => {
  const card = (plugin = EMAIL_CARD, viewer = ME.id, extra: Record<string, unknown> = {}) =>
    renderToStaticMarkup(
      createElement(PluginApprovalCard, {
        approval: { id: "ap-1", title: plugin === EMAIL_CARD ? "Send this email to 3 people?" : "Post to LinkedIn as Acme?", input: plugin === EMAIL_CARD ? EMAIL_INPUT : { text: "x" }, requestedFor: { userId: ME.id, name: "Dana Brooks" }, plugin, ...extra },
        agentName: "Claude Code",
        viewerId: viewer,
        deciding: undefined,
        onDecide: () => undefined,
      }),
    );

  it("shows every address, the subject and the text of a batch, with Send to 3, Edit the draft and Not now", () => {
    const html = card();
    expect(html).toContain("Send this email to 3 people?");
    expect(html).toContain("Gmail · hello@acme.example");
    for (const address of ["riley@northwind.example", "jamie@brightside.example", "morgan@harbor.example"]) expect(html).toContain(address);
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
    expect(html).toContain("Post to LinkedIn as Acme?");
    expect(html).toContain("Checkout is twice as fast this month.");
    // Through Otterflo's API, which fetches it for the people who see the card.
    expect(html).toContain(`src="${cardImageSrc("ap-1", "https://api.otterflo.example/media/1").replaceAll("&", "&amp;")}"`);
    expect(cardImageSrc("ap-1", "https://images.acme.example/a b.png?x=1&y=2")).toMatch(/\/v1\/approvals\/ap-1\/media\?url=https%3A%2F%2Fimages\.acme\.example%2Fa%20b\.png%3Fx%3D1%26y%3D2$/);
    expect(html).toContain("Text and 1 image · public");
    expect(html).toContain("Post now");
    expect(html).toContain("Edit the post");
  });

  it("tells everyone else whom it waits for", () => {
    const html = card(EMAIL_CARD, "u-other");
    expect(html).toContain("Waiting for Dana");
    expect(html).not.toContain("Send to 3");
  });

  it("can't go out when the API cut its input", () => {
    const html = card(EMAIL_CARD, ME.id, { inputTruncated: true });
    expect(html).toContain("Part of this was cut");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Send to 3/);
    expect(html).not.toContain("Edit the draft");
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
      details: "Claude Code would send it through Gmail · hello@acme.example.",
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
    expect(html).toContain("riley@northwind.example");
    expect(html).toContain("Rule: sending email asks a person");
    expect(html).not.toContain("&quot;inputs&quot;");
  });
});
