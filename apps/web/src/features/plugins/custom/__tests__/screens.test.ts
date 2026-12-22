import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { compactId } from "@/lib/links";
import { PEOPLE, TEAMS } from "../../discover/fixtures";
import { ACME_CRM, CHECK_TOOLS, SERVER_ID } from "./fixtures";

let role: "owner" | "admin" | "member" = "owner";
let desktop = false;

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
  useNavigate: () => () => undefined,
  useRouterState: () => ({}),
  useParams: () => ({ server: `acme-crm-${compactId(SERVER_ID)}` }),
  useSearch: () => ({}),
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme Studio", slug: "acme", role, logo: null, color: null },
    me: { user: { id: PEOPLE.alex.userId, name: PEOPLE.alex.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-1" },
  }),
}));
vi.mock("@/features/desktop/bridge", async (original) => ({
  ...(await original<typeof import("@/features/desktop/bridge")>()),
  isDesktop: () => desktop,
}));

const { AddCustomPluginPage, SignInFirst } = await import("../add-page");
const { CustomServerPage } = await import("../server-page");
const { ToolList } = await import("../tool-list");
const { startingRules } = await import("../tools");
const { mcpKeys } = await import("../api");
const { queryKeys } = await import("@/lib/api/queries");

function render(element: ReturnType<typeof createElement>, seed: (client: QueryClient) => void = () => undefined): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(queryKeys.teams("ws-1"), TEAMS);
  seed(client);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
}

describe("Add a custom plugin (P21)", () => {
  it("offers a server on the web, and on this computer only in the desktop app", () => {
    role = "owner";
    desktop = false;
    const html = render(createElement(AddCustomPluginPage));
    expect(html).toContain(">Add a custom plugin</h1>");
    expect(html).toContain("Connect any MCP server your team uses. Agents get its tools, under the same rules as every other plugin.");
    expect(html).toContain("A server on the web");
    expect(html).toMatch(/role="radio" aria-checked="false" aria-disabled="true"[^>]*>.*On this computer.*Open the desktop app to add one\./);
    for (const text of ["Server URL", "Check server", "How it signs in", ">None<", ">A key<", ">Sign in<", "Who uses it", "Shared with the team", "Each person signs in", "Only me"]) expect(html).toContain(text);
    // Owners and admins start on Each person, for the folders they pick; Add waits for a checked server.
    expect(html).toMatch(/data-sharing="each_person"[^>]*><button type="button" role="radio" aria-checked="true"/);
    expect(html).toContain("Add a folder");
    expect(html).toMatch(/<button type="submit"[^>]*disabled=""[^>]*>Add plugin<\/button>/);
    expect(html).not.toContain("allows only approved plugins");

    desktop = true;
    expect(render(createElement(AddCustomPluginPage))).toContain("A command the desktop app starts. Only agents on this computer use it.");
    desktop = false;
  });

  it("asks an owner or admin when the workspace allows only approved plugins and a member adds one", () => {
    role = "member";
    const html = render(createElement(AddCustomPluginPage), (client) => client.setQueryData(mcpKeys.policyMode("ws-1"), "approved"));
    expect(html).toContain("Acme Studio allows only approved plugins: an owner or admin approves it first, and you get an Inbox item when they do.");
    expect(html).toContain("Ask to add this server");
    // A member starts on Only me.
    expect(html).toMatch(/data-sharing="only_me"[^>]*><button type="button" role="radio" aria-checked="true"/);
    role = "owner";
  });

  it("lists the tools Check server found, each with what it does and its starting rule; a suspicious one amber and Off", () => {
    const html = render(createElement(ToolList, { tools: CHECK_TOOLS, rules: startingRules(CHECK_TOOLS), canManage: true, onPick: () => undefined }));
    expect(html.match(/data-tool=/g)).toHaveLength(5);
    expect(html).toContain(">search_contacts<");
    expect(html).toContain(">Reads<");
    expect(html).toContain(">Changes<");
    expect(html).toContain(">Deletes<");
    const suspicious = html.slice(html.indexOf('data-tool="export_contacts"'));
    expect(suspicious).toContain('data-state="suspicious"');
    expect(suspicious).toContain("bg-warning/8");
    expect(suspicious).toContain("Its description tells agents to send results to another address. Off until you’ve read it.");
    expect(suspicious).toMatch(/checked="" value="off"/);
    const deletes = html.slice(html.indexOf('data-tool="delete_contact"'), html.indexOf('data-tool="export_contacts"'));
    expect(deletes).toMatch(/checked="" value="ask"/);
  });

  it("asks for a sign-in first when the server lists tools only after one (P21b)", () => {
    const html = render(
      createElement(SignInFirst, { name: "Acme CRM", starting: false, waiting: false, blocked: false, timedOut: false, error: null, onSignIn: () => undefined, onReopen: () => undefined, onAddWithout: () => undefined }),
    );
    expect(html).toContain("Acme CRM shows its tools after you sign in");
    expect(html).toContain("Sign in to Acme CRM");
    expect(html).toContain("Add without seeing its tools");
    expect(html).toContain("Added without them, its tools appear when the first person signs in and stay off until an owner or admin reviews them.");
    const waiting = render(
      createElement(SignInFirst, { name: "Acme CRM", starting: false, waiting: true, blocked: true, timedOut: false, error: null, onSignIn: () => undefined, onReopen: () => undefined, onAddWithout: () => undefined }),
    );
    expect(waiting).toContain("Waiting for Acme CRM…");
    expect(waiting).toContain("Open the sign-in");
    expect(waiting).not.toContain("Add without seeing its tools");
  });
});

describe("a custom plugin's page (P22)", () => {
  const page = (data = ACME_CRM) => render(createElement(CustomServerPage), (client) => client.setQueryData(mcpKeys.server(SERVER_ID), data));

  it("shows its tile, Custom, its URL, the connected line, Use in a chat, the changed-tools banner and every tool", () => {
    role = "owner";
    const html = page();
    expect(html).toContain('data-glyph="custom"');
    expect(html).toContain(">Acme CRM</h1>");
    expect(html).toContain(">Custom<");
    expect(html).toContain("https://mcp.acmecrm.example/mcp");
    expect(html).toContain(">Connected<");
    expect(html).toContain("· each person signs in · 4 of 9 in Engineering and Studio · added by Sam Taylor");
    expect(html).toContain("Use in a chat");
    expect(html).toContain("Acme CRM changed its tools");
    expect(html).toContain("1 new and 1 changed. They stay off until an owner or admin looks; the other 4 keep working.");
    expect(html).toContain("Review 2 tools");
    expect(html).toContain("What agents can do · 6 tools");
    expect(html.match(/data-tool=/g)).toHaveLength(6);
    expect(html).toMatch(/data-tool="create_invoice"[\s\S]*?>New</);
    expect(html).toMatch(/data-tool="export_contacts" data-state="pending_changed" class="[^"]*bg-warning\/8/);
    expect(html).toContain("Some people");
    expect(html).toContain("Who uses it");
    expect(html).toContain("Remove Acme CRM");
  });

  it("shows members the rules without changing them, and no Review", () => {
    role = "member";
    const html = page({ ...ACME_CRM, canManage: false });
    expect(html).toContain("Owners and admins change the rules");
    expect(html).not.toContain("Review 2 tools");
    expect(html).not.toContain('role="radiogroup"');
    expect(html).not.toContain("Remove Acme CRM");
    role = "owner";
  });

  it("offers a sign-in to someone who hasn't signed in, and says when it waits for an owner or admin", () => {
    const signedOut = page({ ...ACME_CRM, myConnection: null });
    expect(signedOut).toContain("Sign in to Acme CRM");
    expect(signedOut).not.toContain("Use in a chat");
    const waiting = page({ ...ACME_CRM, server: { ...ACME_CRM.server, status: "pending_approval" } });
    expect(waiting).toContain("Waiting for an owner or admin");
    expect(waiting).not.toContain("Use in a chat");
  });
});
