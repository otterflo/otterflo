import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/api/queries";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { PersonMenu } from "../person-menu";

const ACTIVE: ActiveWorkspace = {
  me: { user: { id: "alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "acme" },
  workspace: { id: "acme", name: "Acme", slug: "acme", role: "member" },
};

const buttons = (client: QueryClient, count = 1, disabled = false) =>
  renderToStaticMarkup(
    createElement(QueryClientProvider, {
      client,
      children: createElement(ActiveWorkspaceContext, {
        value: ACTIVE,
        children: createElement(
          Fragment,
          null,
          ...Array.from({ length: count }, (_, key) => createElement(PersonMenu, { key, value: null, onPick: () => {}, disabled, trigger: createElement("button", { type: "button" }, "Who does it") })),
        ),
      }),
    }),
  );

afterEach(() => vi.restoreAllMocks());

describe("PersonMenu", () => {
  it("is only its button until it opens", () => {
    const client = new QueryClient();
    client.setQueryData(queryKeys.members("acme"), []);
    const html = buttons(client);
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).not.toContain("Alex Morgan");
    expect(buttons(client, 1, true)).toContain("disabled");
  });

  it("asks for the workspace's people once, however many buttons a page has", () => {
    const asked = vi.spyOn(api, "listMembers").mockResolvedValue([]);
    const client = new QueryClient();
    buttons(client, 3);
    expect(asked.mock.calls).toEqual([["acme"]]);
  });

  it("asks nothing when the app has them already", () => {
    const asked = vi.spyOn(api, "listMembers").mockResolvedValue([]);
    const client = new QueryClient();
    client.setQueryData(queryKeys.members("acme"), []);
    buttons(client);
    expect(asked).not.toHaveBeenCalled();
  });
});
