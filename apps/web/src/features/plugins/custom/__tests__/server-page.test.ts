import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACME, appAt, GLOBEX, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { queryKeys } from "@/lib/api/queries";
import { compactId } from "@/lib/links";
import { TEAMS } from "../../discover/fixtures";
import { mcpKeys } from "../api";
import { reviewRules } from "../review-dialog";
import { CustomServerPage } from "../server-page";
import { ACME_CRM, SERVER_ID } from "./fixtures";

/* A custom plugin's page, as an owner of the workspace gets it (Acme), and as a member does (Blue Fern). */

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
  useParams: () => ({ server: `acme-crm-${compactId(SERVER_ID)}` }),
}));

beforeEach(() => vi.stubGlobal("localStorage", memoryStorage()));
afterEach(() => vi.unstubAllGlobals());

async function page(data = ACME_CRM, workspace = ACME): Promise<string> {
  const app = await appAt(`/w/${workspace === ACME ? "acme" : "blue-fern"}/plugins/custom/acme-crm-${compactId(SERVER_ID)}`);
  app.queryClient.setQueryData(queryKeys.teams(workspace), TEAMS);
  app.queryClient.setQueryData(mcpKeys.server(SERVER_ID), data);
  return app.drawn(createElement(CustomServerPage));
}

describe("a custom plugin's page", async () => {
  it("shows its address, who added it, who can use it, what changed and every tool with its rule", async () => {
    const html = await page();
    expect(html).toContain('data-glyph="custom"');
    expect(html).toContain("Acme CRM</h1>");
    expect(html).toContain("mcp.acmecrm.example/mcp");
    expect(html).toContain("Added by Sam Taylor");
    expect(html).toContain("Used by 2 team folders");
    expect(html).toContain("Acme CRM changed its tools");
    expect(html).toContain("1 new and 1 changed. They stay blocked until an owner or admin looks; the other 4 keep working.");
    expect(html).toContain("Review 2 tools");
    expect(html.match(/data-tool=/g)).toHaveLength(6);
    expect(html).toMatch(/data-tool="create_invoice"[\s\S]*?>New</);
    expect(html).toMatch(/data-tool="export_contacts" data-state="pending_changed"[\s\S]*?aria-label="export_contacts: Blocked"/);
    expect(html).toContain('aria-label="update_deal_stage: Allow in Auto"');
    expect(html).toContain("Some people");
  });

  it("keeps a waiting tool blocked under a lock, and says a lock elsewhere", async () => {
    const lock = { kind: "lock" as const, rule: "allowed" as const };
    const html = await page({ ...ACME_CRM, tools: ACME_CRM.tools.map((tool) => ({ ...tool, policy: lock })) });
    const waiting = html.slice(html.indexOf('data-tool="export_contacts"'), html.indexOf("</li>", html.indexOf('data-tool="export_contacts"')));
    expect(waiting).toContain("Blocked");
    expect(waiting).not.toContain("Always allow");
    expect(waiting).not.toContain("Locked by your workspace");
    expect(html.match(/Locked by your workspace/g)).toHaveLength(4);
  });

  it("shows members the rules without a menu, and no Review", async () => {
    const html = await page({ ...ACME_CRM, canManage: false }, GLOBEX);
    expect(html).toContain("Always allow");
    expect(html).not.toContain('aria-label="search_contacts: Always allow"');
    expect(html).not.toContain("Review 2 tools");
  });

  it("offers a sign-in to someone who hasn't signed in, and a yes or no to an owner while it waits for one", async () => {
    expect(await page({ ...ACME_CRM, myConnection: null })).toContain("Sign in to Acme CRM");
    const asked = { ...ACME_CRM, server: { ...ACME_CRM.server, status: "pending_approval" as const } };
    const html = await page(asked);
    expect(html).toContain("Sam Taylor asked for it. Agents can use it once you approve it.");
    expect(html).toContain("Approve");
    expect(html).not.toContain("Review 2 tools");
    expect(await page({ ...asked, canManage: false }, GLOBEX)).toContain("Agents can use Acme CRM once an owner or admin approves it.");
  });

  it("starts a review on what each waiting tool says it does", () => {
    expect(reviewRules(ACME_CRM.tools)).toEqual({ export_contacts: "allowed", create_invoice: "needs_approval" });
  });
});
