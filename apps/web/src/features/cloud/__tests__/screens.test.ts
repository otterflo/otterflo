import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { LINKED, NOT_LINKED, STORAGE_KEY, USES } from "./fixtures";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
  useNavigate: () => () => undefined,
  useSearch: () => ({}),
  useRouterState: () => ({}),
  useParams: () => ({}),
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme", slug: "acme", role: "owner", logo: null, color: null },
    me: { user: { id: "user-alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-1" },
  }),
}));

const { OtterfloCloudPage } = await import("../cloud-page");
const { CloudStoragePage } = await import("../storage-page");
const { LinkDoneView } = await import("../link-done-page");
const { cloudKeys } = await import("../api");
const { linkDonePage } = await import("../hand-off");

function render(element: ReturnType<typeof createElement>, seed: (client: QueryClient) => void): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  seed(client);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
}

const cloudPage = (link: typeof LINKED, extra: (client: QueryClient) => void = () => undefined) =>
  render(createElement(OtterfloCloudPage), (client) => {
    client.setQueryData(cloudKeys.link, link);
    client.setQueryData(cloudKeys.uses, USES);
    extra(client);
  });

describe("Settings › Otterflo Cloud, not linked (W126)", () => {
  it("shows the four services, what each replaces and sends, Link this server and Paste a key instead", () => {
    const html = cloudPage(NOT_LINKED);
    for (const text of [
      "Otterflo Cloud",
      "Optional services for this server, with one key. Every workspace on it can use them.",
      "Self-hosted · otterflo.acme.example",
      "Link this server to Otterflo Cloud",
      "Not linked",
      "Your server works without it. Turn on only what you need.",
      "Paste a key instead",
      "Link this server",
      "One key",
      "Pick any",
      "IMAP email, GitHub and databases",
      "Each workspace’s own model keys",
      "A GitHub App you register",
      "Your own bucket: a folder, S3, R2 or B2",
      "Workspace names",
      "Each call and its input",
      "Prompts, passed through",
      // contracts/web-tools.md: the web tools come with models.
      "and web search for agents",
      "Web searches and pages, passed through",
      "Never stored",
      "Files, encrypted on this server first",
      "Rules, approvals and budgets stay on this server. The cloud never gets your people’s names or emails.",
      "What leaves your server",
    ]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain("PrimaryAPI");
  });
});

describe("Settings › Otterflo Cloud, linked (W129)", () => {
  it("shows the account and plan, who linked it, the key's last 4 and its source, each service's switch and this month's use", () => {
    const html = cloudPage(LINKED);
    for (const text of [
      "Acme",
      "Team plan",
      "Linked by Alex Morgan on Nov 28 · the Otterflo account pays for what this server uses",
      "Manage on app.otterflo.com",
      "ofck_…7Q2m",
      "From sign-in",
      "· sealed on this server",
      "Rotate key",
      "Unlink",
      "This month · resets Dec 1",
      "1,284",
      "62%",
      "of the allowance · 4.1M tokens",
      "Otterflo’s GitHub App, on github.com/acme",
      "2.3 GB",
      "212 GB",
      "In use",
      "Holds this server’s files, encrypted here first",
      "Turning a service off works at once. Members see the link and its services, not the key or usage.",
    ]) {
      expect(html).toContain(text);
    }
    expect(html).toContain('href="https://app.otterflo.com/account/servers/ins_1"');
    // Storage's switch is locked while it holds the files (default 4).
    expect(html).toMatch(/aria-label="Storage on"[^>]*data-disabled|data-disabled[^>]*aria-label="Storage on"/);
  });

  it("puts the server's settings in place of the key strip for a key from the environment: no Rotate key, no Unlink", () => {
    const html = cloudPage({ ...LINKED, key: { last4: "7Q2m", source: "environment" }, linkedBy: null, linkedAt: null });
    expect(html).toContain("Linked by this server’s settings");
    expect(html).toContain("The key comes from OTTERFLO_CLOUD_KEY. To change or remove it, edit the server’s settings.");
    expect(html).not.toContain("Rotate key");
    expect(html).not.toContain(">Unlink<");
  });

  it("shows a service's state in place of its use (W131)", () => {
    const html = cloudPage({
      ...LINKED,
      services: {
        plugins: { on: false, approved: true, state: "off", message: null },
        models: { on: true, approved: true, state: "plan_limit", message: null },
        github: { on: true, approved: true, state: "unavailable", message: null },
        storage: { on: false, approved: false, state: "not_approved", message: null, inUse: false },
      },
      limits: [{ service: "models", meter: "cost_micros", state: "reached", resetsAt: "2026-12-01T00:00:00.000Z" }],
    });
    expect(html).toContain("Approve on app.otterflo.com");
    expect(html).toContain("Not approved for this key yet");
    expect(html).toContain("Allowance used up until Dec 1");
    expect(html).toContain("100%");
    expect(html).toContain("Unavailable right now · pushes wait");
    expect(html).toContain("Off · app accounts can’t be used; IMAP, GitHub and databases work");
  });
});

describe("Settings › Otterflo Cloud for a member (W130)", () => {
  it("shows the link and its services read only", () => {
    const html = cloudPage({ ...LINKED, canManage: false, key: null, usage: null, services: { ...LINKED.services, storage: { on: false, approved: true, state: "off", message: null } } });
    expect(html).toContain("Linked to Otterflo Cloud");
    expect(html).toContain("By Alex Morgan on Nov 28 · server admins manage it");
    expect(html).toContain("View only");
    expect(html).toContain(">On<");
    expect(html).toContain(">Off<");
    for (const text of ["Rotate key", "Unlink", "Paste a key instead", "ofck_", "1,284"]) expect(html).not.toContain(text);
  });

  it("says a server admin can link it when it isn't linked", () => {
    const html = cloudPage({ ...NOT_LINKED, canManage: false });
    expect(html).toContain("This server runs on its own. A server admin can link it to Otterflo Cloud.");
    expect(html).not.toContain("Link this server");
  });
});

describe("Settings › Otterflo Cloud › Storage (W135a)", () => {
  it("shows where files live, the outage warning, the storage key's versions and backup, encryption and moving", () => {
    const html = render(createElement(CloudStoragePage), (client) => {
      client.setQueryData(cloudKeys.link, LINKED);
      client.setQueryData(cloudKeys.storageKey, STORAGE_KEY);
    });
    for (const text of [
      "This server’s files in Otterflo Cloud, encrypted here before they leave.",
      "Your devices",
      "Names, folders, versions, small files and the storage key",
      "Encrypted chunks",
      "212 GB it can’t read: no content, no names",
      "While Otterflo Cloud storage is down, files that aren’t on your devices can’t be opened.",
      "Storage key",
      "Backed up",
      "Alex Morgan confirmed a copy outside the server on Nov 28.",
      "Download the storage key",
      "Lose the key and the files are gone for good. Not this server, not Otterflo Cloud, not support can open them.",
      "New files, and those written since Nov 20",
      "Rekey, then drop",
      "otterflo-storage key export",
      "STORAGE_ENCRYPTION=off",
      "otterflo-storage migrate --to cloud.env",
      "otterflo-storage migrate --to my-bucket.env",
    ]) {
      expect(html).toContain(text);
    }
  });

  it("warns when encryption is off, with no key to back up", () => {
    const html = render(createElement(CloudStoragePage), (client) => {
      client.setQueryData(cloudKeys.link, LINKED);
      client.setQueryData(cloudKeys.storageKey, { ...STORAGE_KEY, encryption: "off", versions: [], kept: null });
    });
    expect(html).toContain("Encryption is off");
    expect(html).toContain("Otterflo Cloud stores this server’s files as they are. To turn it on, move them to a new store.");
    expect(html).not.toContain("Download the storage key");
    expect(html).not.toContain("the storage key");
  });

  it("claims nothing about encryption to a member, who isn’t told how the files are kept", () => {
    const html = render(createElement(CloudStoragePage), (client) => {
      client.setQueryData(cloudKeys.link, { ...LINKED, canManage: false, usage: null });
    });
    expect(html).toContain("This server’s files in Otterflo Cloud.");
    expect(html).toContain("STORAGE_ENCRYPTION on this server says whether it encrypts files before they leave.");
    for (const claim of ["encrypted here before they leave", "Encrypted chunks", "it can’t read", "stored as they are", "the storage key", "Encryption is off"]) expect(html).not.toContain(claim);
  });
});

describe("The tab that comes back (W127)", () => {
  it("says the server is linked, with the way back", () => {
    const html = renderToStaticMarkup(createElement(LinkDoneView, { page: linkDonePage("?status=linked") }));
    expect(html).toContain("This server is linked");
    expect(html).toContain("Otterflo has it. You can close this tab.");
    expect(html).toContain('href="/settings/otterflo-cloud"');
  });
});
