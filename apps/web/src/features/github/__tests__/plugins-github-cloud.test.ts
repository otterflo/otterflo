import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { CloudLink } from "@/features/cloud/types";
import type { GithubStatus } from "../types";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#otterflo-cloud", className }, children),
  useNavigate: () => () => undefined,
  useRouterState: () => ({}),
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({ workspace: { id: "ws_1", name: "Acme", slug: "acme", role: "owner" }, me: { user: { id: "u1", name: "Alex Morgan" } } }),
}));

const { GithubCard, InstallationInUse, installResult, OWN_GITHUB_APP_DOCS_URL } = await import("../plugins-github");
const { cloudKeys } = await import("@/features/cloud/api");

const SERVICE = { on: false, approved: false, state: "off" as const, message: null };
function link(partial: Partial<CloudLink>): CloudLink {
  return {
    mode: "self_hosted",
    status: "none",
    statusAt: null,
    statusReason: null,
    checkedAt: null,
    canManage: true,
    server: { id: "s1", name: "Acme", host: "otterflo.acme.example" },
    account: null,
    linkedBy: null,
    linkedAt: null,
    key: null,
    services: { plugins: SERVICE, models: SERVICE, github: SERVICE, storage: SERVICE },
    limits: [],
    usage: null,
    links: null,
    ...partial,
  };
}

function render(element: ReturnType<typeof createElement>, cloud?: CloudLink): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  if (cloud) client.setQueryData(cloudKeys.link, cloud);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
}

const card = (status: GithubStatus | null, manage = true) => createElement(GithubCard, { status, manage, workspaceName: "Acme", workspaceId: "ws_1" });
const cloud: GithubStatus = { configured: true, provider: "cloud", actsAs: "app", installation: null };

describe("GitHub through Otterflo's App", () => {
  it("installs Otterflo's app through Otterflo Cloud, with nothing to register here", () => {
    const html = render(card(cloud));
    expect(html).toContain("Not connected");
    expect(html).toContain("Through Otterflo Cloud");
    expect(html).toContain("Put Acme’s repos in Files with Otterflo’s GitHub App. Otterflo Cloud asks you to confirm, then GitHub opens.");
    expect(html).toMatch(/<button[^>]*>(?:<[^>]+>)*Install on GitHub/);
    for (const step of ["Install Otterflo’s app", "Pick repos to share", "Put each one in a folder"]) expect(html).toContain(step);
    expect(html).toContain("Push to its own otterflo/… branches");
    expect(html).toContain("Sees repos you didn’t pick");
    expect(html).toContain("otterflo[bot]</span>. Commits stay “Agent for Alex Morgan”.");
  });

  it("says nothing of the cloud for the server's own App", () => {
    const html = render(card({ ...cloud, provider: "direct" }));
    expect(html).not.toContain("Through Otterflo Cloud");
    expect(html).not.toContain("otterflo[bot]");
    expect(html).toContain("Install the app");
  });

  it("tells a member an owner or admin installs it", () => {
    const html = render(card(cloud, false));
    expect(html).toContain("Through Otterflo Cloud");
    expect(html).toContain("An owner or admin can install it");
    expect(html).not.toContain("Install on GitHub");
  });

  it("offers a server admin Link this server first, then a GitHub App of their own", () => {
    const html = render(card(null), link({}));
    expect(html).toContain("GitHub isn’t set up on this server");
    expect(html).toContain("Use Otterflo’s app through Otterflo Cloud, or register a GitHub App of your own.");
    expect(html).toContain(`href="${OWN_GITHUB_APP_DOCS_URL}"`);
    expect(html).toContain("Your own app");
    expect(html).toContain("Link this server");
    expect(html.indexOf("Your own app")).toBeLessThan(html.indexOf("Link this server"));
  });

  it("gives a member the sentence without Link this server", () => {
    const html = render(card(null), link({ canManage: false }));
    expect(html).toContain("GitHub isn’t set up on this server");
    expect(html).not.toContain("Link this server");
  });

  it("names the account another Otterflo workspace has, with Try again", () => {
    const html = render(createElement(InstallationInUse, { login: "acme", workspaceId: "ws_1", manage: true, onTryAgain: () => undefined }));
    expect(html).toContain("acme is linked to another Otterflo workspace");
    expect(html).toContain("One GitHub account works with one workspace. Remove it there first, then install again.");
    expect(html).toContain("Try again");
    const unknown = render(createElement(InstallationInUse, { login: null, workspaceId: "ws_1", manage: false, onTryAgain: () => undefined }));
    expect(unknown).toContain("This GitHub account is linked to another Otterflo workspace");
    expect(unknown).not.toContain("Try again");
  });
});

describe("the install's return", () => {
  it("reads connected, an account in use (by its code), and other errors", () => {
    expect(installResult({})).toBeNull();
    expect(installResult({ github: "connected" })).toEqual({ kind: "connected" });
    expect(installResult({ github: "error", code: "installation_in_use", account: "acme", reason: "acme is linked to another Otterflo workspace. Remove it there first." })).toEqual({ kind: "in_use", login: "acme" });
    expect(installResult({ github: "error", code: "installation_in_use" })).toEqual({ kind: "in_use", login: null });
    // The sentence alone is an ordinary error: only the code says the account is in use.
    expect(installResult({ github: "error", reason: "acme is linked to another Otterflo workspace. Remove it there first." })).toEqual({ kind: "error", reason: "acme is linked to another Otterflo workspace. Remove it there first." });
    expect(installResult({ github: "error", reason: "The install link expired. Start again from Otterflo." })).toEqual({ kind: "error", reason: "The install link expired. Start again from Otterflo." });
  });
});
