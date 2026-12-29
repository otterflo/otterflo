import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me, WorkspaceSummary } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { AccountPage } from "../account-page";

const ACME: WorkspaceSummary = { id: "ws-1", name: "Acme", slug: "acme", role: "member" };
const ALEX: Me = { user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [ACME], activeWorkspaceId: ACME.id };

describe("Settings › Account", () => {
  // The sign-in rows read the page's address.
  beforeEach(() => void vi.stubGlobal("window", { location: { search: "", href: "https://otterflo.acme.example/w/acme/settings/account" } }));
  afterEach(() => void vi.unstubAllGlobals());

  it("has the parts of an account, and how files open on this device beside the devices", () => {
    const page = createElement(ActiveWorkspaceContext, { value: { me: ALEX, workspace: ACME } }, createElement(AccountPage));
    const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, page));
    const parts = [...html.matchAll(/<section aria-label="([^"]+)"/g)].map((match) => match[1]);
    expect(parts).toEqual(["Profile", "Sign-in", "Colleagues", "Agents", "On this device", "Devices"]);
    expect(html).toContain(">Look at files without keeping them open<");
    // Light or dark and More detail are on a page of their own (./look-page.test.ts).
    expect(html).not.toContain("More detail");
  });
});
