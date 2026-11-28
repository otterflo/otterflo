import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Me, Team, WorkspaceRole } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { queryKeys } from "@/lib/api/queries";
import type { Secret } from "../types";

// Rows are links to `?secret=<id>`: plain anchors here, with the search they carry. The page reads
// which secret is open from the URL.
const route = vi.hoisted(() => ({ search: {} as { secret?: string } }));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ search, className, children, ...rest }: { search?: { secret?: string }; className?: string; children: ReactNode; "aria-current"?: string }) =>
    createElement("a", { href: `?secret=${search?.secret ?? ""}`, className, "aria-current": rest["aria-current"] }, children),
  useSearch: () => route.search,
  useNavigate: () => () => Promise.resolve(),
}));

const { SecretsList, SecretsPage } = await import("../secrets-page");
const { secretKeys } = await import("../api");

const NOW = new Date(2026, 10, 27, 14, 30);
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const workspace = { id: "ws-1", name: "Acme", slug: "acme", logo: null, color: null };

const teams: Team[] = [
  { id: "team-dev", name: "Development", key: "DEV", color: "indigo", icon: "code", rootId: "root-dev", isGeneral: false, memberCount: 4, isMember: true },
  { id: "team-mkt", name: "Marketing", key: "MKT", color: "violet", icon: "megaphone", rootId: "root-mkt", isGeneral: false, memberCount: 3, isMember: true },
];

/** W117a's four secrets. */
const secrets: Secret[] = [
  {
    id: "s-stripe",
    workspaceId: "ws-1",
    name: "STRIPE_SECRET_KEY",
    scope: { kind: "repo", path: "/Development/web", teamId: "team-dev", mountId: "mount-web", repo: "acme/web" },
    uses: ["tasks_that_change_it", "fixing_failed_checks"],
    routines: null,
    createdBy: { userId: "u-alex", name: "Alex Morgan" },
    updatedBy: { userId: "u-alex", name: "Alex Morgan" },
    createdAt: new Date(2026, 10, 26, 9).toISOString(),
    updatedAt: new Date(2026, 10, 26, 9).toISOString(),
    lastUsedAt: minutesAgo(12),
  },
  {
    id: "s-sendgrid",
    workspaceId: "ws-1",
    name: "SENDGRID_API_KEY",
    scope: { kind: "workspace", path: null },
    uses: ["tasks_that_change_it", "fixing_failed_checks", "routines", "chats"],
    routines: null,
    createdBy: { userId: "u-sam", name: "Sam Taylor" },
    updatedBy: { userId: "u-sam", name: "Sam Taylor" },
    createdAt: new Date(2026, 10, 12, 9).toISOString(),
    updatedAt: new Date(2026, 10, 12, 9).toISOString(),
    lastUsedAt: new Date(2026, 10, 26, 18).toISOString(),
  },
  {
    id: "s-orders",
    workspaceId: "ws-1",
    name: "ORDERS_DB_URL",
    scope: { kind: "repo", path: "/Development/api", teamId: "team-dev", mountId: "mount-api", repo: "acme/api" },
    uses: ["routines"],
    routines: [{ id: "r-nightly", name: "Nightly import" }],
    createdBy: { userId: "u-alex", name: "Alex Morgan" },
    updatedBy: { userId: "u-alex", name: "Alex Morgan" },
    createdAt: new Date(2026, 10, 20, 9).toISOString(),
    updatedAt: new Date(2026, 10, 20, 9).toISOString(),
    lastUsedAt: new Date(2026, 10, 27, 2).toISOString(),
  },
  {
    id: "s-slack",
    workspaceId: "ws-1",
    name: "SLACK_WEBHOOK_URL",
    scope: { kind: "folder", path: "/Marketing", teamId: "team-mkt" },
    uses: ["chats"],
    routines: null,
    createdBy: { userId: "u-dana", name: "Dana Brooks" },
    updatedBy: { userId: "u-dana", name: "Dana Brooks" },
    createdAt: new Date(2026, 10, 3, 9).toISOString(),
    updatedAt: new Date(2026, 10, 3, 9).toISOString(),
    lastUsedAt: null,
  },
];

/** The rows' secrets, in order. */
const rows = (html: string) => [...html.matchAll(/<a href="\?secret=([^"]*)"/g)].map(([, id]) => id);

function list(openId: string | null = null): string {
  return renderToStaticMarkup(createElement(SecretsList, { secrets, workspace, teams, openId, now: NOW }));
}

function page(role: WorkspaceRole, openId?: string): string {
  route.search = openId ? { secret: openId } : {};
  const client = new QueryClient();
  client.setQueryData(secretKeys.all("ws-1"), secrets);
  client.setQueryData(queryKeys.teams("ws-1"), teams);
  const me = { user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example" }, workspaces: [], activeWorkspaceId: "ws-1" } as unknown as Me;
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(ActiveWorkspaceContext, { value: { me, workspace: { ...workspace, role } } }, createElement(SecretsPage)),
    ),
  );
}

describe("Settings › Secrets (W117a)", () => {
  it("lists each secret: name, who saved it, where it works, which runs, last used", () => {
    const html = list();
    expect(rows(html)).toEqual(["s-stripe", "s-sendgrid", "s-orders", "s-slack"]);
    expect(html).toContain("STRIPE_SECRET_KEY");
    expect(html).toContain("Alex Morgan · Nov 26");
    expect(html).toContain("Sam Taylor · Nov 12");
    expect(html).toContain("12 min ago");
    expect(html).toContain("Yesterday");
    expect(html).toContain("Today, 2:00");
    expect(html).toContain("Not yet");
    // Values never: only the eight dots.
    expect(html.match(/••••••••/g)).toHaveLength(4);
  });

  it("draws where it works and which runs as W117a's chips", () => {
    const html = list();
    expect(html).toMatch(/Development \/<\/span><span[^>]*>web</);
    expect(html).toContain("Whole workspace");
    expect(html).toMatch(/Development \/<\/span><span[^>]*>api</);
    expect(html).toMatch(/>Marketing</);
    expect(html).toContain(">Tasks<");
    expect(html).toContain(">Check fixes<");
    expect(html).toContain(">All runs<");
    expect(html).toContain(">Nightly import<");
    expect(html).toContain(">Chats<");
    expect(html).toContain(">asks first<");
  });

  it("says who changes secrets, and counts them", () => {
    const html = list();
    expect(html).toContain("Never in files, chats or logs");
    expect(html).toContain("Hidden for good once saved");
    expect(html).toContain("Works in one folder, repo or everywhere");
    expect(html).toContain("Only the runs you pick");
    expect(html).toContain("Only owners and admins add and change secrets. Runs get them when they start, never as text.");
    expect(html).toContain("4 secrets");
  });

  it("marks the open secret's row", () => {
    const html = list("s-stripe");
    expect(html).toMatch(/<a href="\?secret=s-stripe"[^>]*aria-current="true"/);
    expect(html).not.toMatch(/<a href="\?secret=s-slack"[^>]*aria-current/);
  });

  it("lets owners and admins add a secret; members only read", () => {
    expect(page("admin")).toContain("Add secret");
    expect(page("owner")).toContain("Add secret");
    const member = page("member");
    expect(member).toContain("STRIPE_SECRET_KEY");
    expect(member).not.toContain("Add secret");
  });

  it("opens the secret from the URL on the right (W117c), read only for members", () => {
    const admin = page("admin", "s-stripe");
    expect(admin).toMatch(/<aside aria-label="Secret STRIPE_SECRET_KEY"/);
    expect(admin).toContain("Replace value");
    expect(admin).toContain("Delete secret");
    const member = page("member", "s-stripe");
    expect(member).toMatch(/<aside aria-label="Secret STRIPE_SECRET_KEY"/);
    expect(member).toContain("The value is hidden for good");
    expect(member).not.toContain("Replace value");
    expect(member).not.toContain(">Change<");
    expect(member).not.toContain("Delete secret");
    // A secret that isn't in the list opens nothing.
    expect(page("admin", "gone")).not.toContain("<aside");
  });
});
