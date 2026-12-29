import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { PEOPLE, TEAMS } from "../../discover/fixtures";
import { CHECK_TOOLS } from "./fixtures";

let role: "owner" | "admin" | "member" = "owner";
let desktop = false;

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
  useNavigate: () => () => undefined,
  useRouterState: () => ({}),
  useParams: () => ({}),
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
const { ToolGroups } = await import("../tool-list");
const { mcpKeys } = await import("../api");
const { queryKeys } = await import("@/lib/api/queries");

function render(element: ReturnType<typeof createElement>, seed: (client: QueryClient) => void = () => undefined): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(queryKeys.teams("ws-1"), TEAMS);
  seed(client);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
}

const nothing = () => undefined;

describe("adding a custom plugin", () => {
  it("offers a server on the web, and one on this computer only in the desktop app", () => {
    role = "owner";
    desktop = false;
    const html = render(createElement(AddCustomPluginPage));
    expect(html).toContain("Add a custom plugin</h1>");
    expect(html).toContain("On the web");
    expect(html).toContain("Open the desktop app to add one on this computer.");
    for (const text of ["Server address", "Check server", "How it signs in", ">None<", ">A key<", ">Sign in<", "Whose sign-in agents use", "Shared with the team", "Each person signs in", "Only me"]) expect(html).toContain(text);
    // Owners and admins start on each person's own, for the folders they pick, and Add waits for a checked server.
    expect(html).toContain("Who can use it");
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled=""[^>]*>(?:<[^>]+>)*Add plugin/);
    expect(html).not.toContain("allows only approved plugins");

    desktop = true;
    expect(render(createElement(AddCustomPluginPage))).toContain("Agents in chats, tasks and routines can use it.");
    desktop = false;
  });

  it("asks an owner or admin when the workspace allows only approved plugins and a member adds one", () => {
    role = "member";
    const html = render(createElement(AddCustomPluginPage), (client) => client.setQueryData(mcpKeys.policyMode("ws-1"), "approved"));
    expect(html).toContain("Acme Studio allows only approved plugins: an owner or admin approves it first, and you get an Inbox item when they do.");
    expect(html).toContain("Ask to add this server");
    // A member starts on their own, which no team folder uses.
    expect(html).not.toContain("Who can use it");
    role = "owner";
  });

  it("lists the tools Check server found, each with the rule it starts with; a suspicious one says why and stays blocked", () => {
    const html = render(createElement(ToolGroups, { tools: CHECK_TOOLS, onPick: nothing }));
    expect(html.match(/data-tool=/g)).toHaveLength(5);
    expect(html).toMatch(/Reads <span[^>]*>3</);
    expect(html).toMatch(/Changes <span[^>]*>2</);
    expect(html).toContain('aria-label="search_contacts: Always allow"');
    expect(html).toContain('aria-label="update_deal_stage: Allow in Auto"');
    expect(html).toContain('aria-label="delete_contact: Ask first"');
    expect(html).toContain('aria-label="export_contacts: Blocked"');
    expect(html).toContain("Its description tells agents to send results to another address. Blocked until someone allows it.");
  });

  it("says what a sign-in is for when the server lists its tools only after one", () => {
    const html = render(createElement(SignInFirst, { name: "Acme CRM", waiting: false, blocked: false, timedOut: false, error: null, onReopen: nothing, onStop: nothing }));
    expect(html).toContain("Acme CRM shows its tools after you sign in");
    expect(html).toContain("they show up when the first person signs in and stay blocked until an owner or admin has looked");
    const waiting = render(createElement(SignInFirst, { name: "Acme CRM", waiting: true, blocked: true, timedOut: false, error: null, onReopen: nothing, onStop: nothing }));
    expect(waiting).toContain("Finish signing in in the other tab.");
    expect(waiting).toContain("Open the sign-in");
  });
});
