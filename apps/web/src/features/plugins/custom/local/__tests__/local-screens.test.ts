import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LocalServer, LocalServersView } from "../local-bridge";

vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme", slug: "acme", role: "member", logo: null, color: null },
    me: { user: { id: "u1", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-1" },
  }),
}));

const { LocalServerForm, ProbeResultView } = await import("../local-form");
const { LocalServersGroup } = await import("../local-group");
const { localServerKeys } = await import("../local-bridge");

const ACME: LocalServer = {
  id: "lm_1",
  name: "Acme CRM",
  entry: "acme-crm",
  command: "npx",
  args: ["-y", "@acme/mcp-server"],
  env: [
    { name: "ACME_REGION", value: "us", secret: false },
    { name: "ACME_TOKEN", value: null, secret: true },
  ],
  enabled: true,
  createdAt: "2026-12-20T10:00:00Z",
  updatedAt: "2026-12-20T10:00:00Z",
};

const BASE = ["accounts", "activeAccount", "switchAccount", "addAccount", "signOut", "authHeader", "drives", "setDrive", "keepOnThisMac", "revealInFinder", "claudeCode", "connect", "disconnect", "openIn", "syncStatus", "pauseSync"];
const LOCAL = ["localServers", "addLocalServer", "updateLocalServer", "setLocalServerEnabled", "removeLocalServer", "testLocalServer"];

/** The page inside the desktop app (or a browser, with `methods` empty). */
function inApp(methods: string[] = [...BASE, ...LOCAL]) {
  const bridge = Object.fromEntries(methods.map((name) => [name, vi.fn()]));
  (globalThis as { window?: unknown }).window = { otterfloDesktop: methods.length ? bridge : undefined, addEventListener() {}, removeEventListener() {} };
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

function render(element: React.ReactElement, view?: LocalServersView) {
  const client = new QueryClient();
  if (view) client.setQueryData(localServerKeys.one("u1", "ws-1"), view);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
}

const VIEW: LocalServersView = { workspaceId: "ws-1", allowed: true, onThisComputer: true, servers: [ACME] };

describe("the On this computer form", () => {
  it("says to open the desktop app in a browser", () => {
    const html = render(createElement(LocalServerForm));
    expect(html).toContain("Open the desktop app to add one.");
    expect(html).not.toContain("<form");
    // An app from before local servers says the same.
    inApp(BASE);
    expect(render(createElement(LocalServerForm))).toContain("Open the desktop app to add one.");
  });

  it("asks for a name, the command, its arguments and its environment", () => {
    inApp();
    const html = render(createElement(LocalServerForm, { onCancel: () => undefined }), VIEW);
    for (const text of ["Name", "Command", "Arguments", "Environment", "Test", "Add a variable", "Cancel", "Secret values stay in this computer’s keychain", "Only agents on this computer see it."]) {
      expect(html).toContain(text);
    }
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Add<\/button>/);
  });

  it("edits a saved server without its secret in the page", () => {
    inApp();
    const html = render(createElement(LocalServerForm, { server: ACME }), VIEW);
    expect(html).toContain('value="Acme CRM"');
    expect(html).toContain('value="-y @acme/mcp-server"');
    expect(html).toContain('value="ACME_TOKEN"');
    expect(html).toContain('type="password"');
    expect(html).toContain('placeholder="Saved in the keychain"');
    expect(html).toContain(">Save</button>");
  });

  it("can't add one where the workspace doesn't allow them", () => {
    inApp();
    const html = render(createElement(LocalServerForm), { ...VIEW, allowed: false });
    expect(html).toContain("Acme doesn’t allow MCP servers on people’s computers.");
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled=""/);
  });

  it("shows the Test's tools, or why it didn't start with its log", () => {
    const ok = renderToStaticMarkup(
      createElement(ProbeResultView, { result: { ok: true, server: "acme 1.2.0", tools: [{ name: "search_contacts", title: null, description: "Find contacts." }], message: null, log: null } }),
    );
    expect(ok).toContain("acme 1.2.0 · 1 tool");
    expect(ok).toContain("search_contacts");
    expect(ok).toContain("Find contacts.");
    const failed = renderToStaticMarkup(createElement(ProbeResultView, { result: { ok: false, server: null, tools: [], message: "The server stopped before it answered.", log: "ACME_TOKEN is missing" } }));
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("ACME_TOKEN is missing");
  });
});

describe("the On this computer group", () => {
  it("is nothing outside the desktop app", () => {
    expect(render(createElement(LocalServersGroup))).toBe("");
  });

  it("lists each server with its command, badge and switch", () => {
    inApp();
    const html = render(createElement(LocalServersGroup), { ...VIEW, servers: [ACME, { ...ACME, id: "lm_2", name: "Notes", command: "uvx", args: ["notes-mcp"], enabled: false }] });
    expect(html).toContain("On this computer");
    expect(html).toContain("Add a server");
    expect(html).toContain("Acme CRM");
    expect(html).toContain("npx -y @acme/mcp-server");
    expect(html).toContain("uvx notes-mcp");
    expect(html).toContain("Custom");
    expect(html).toContain('aria-label="Acme CRM is on: agents here see it"');
    expect(html).toContain('aria-label="Notes is off"');
    expect(html).not.toContain("ACME_TOKEN");
  });

  it("says when agents here can't see them", () => {
    inApp();
    expect(render(createElement(LocalServersGroup), { ...VIEW, allowed: false })).toContain("Acme doesn’t allow MCP servers on people’s computers: agents here don’t see these.");
    expect(render(createElement(LocalServersGroup), { ...VIEW, onThisComputer: false })).toContain("Acme isn’t on this computer as a folder or drive yet.");
    expect(render(createElement(LocalServersGroup), { ...VIEW, servers: [] })).toContain("Add an MCP server that runs on this computer");
  });
});
