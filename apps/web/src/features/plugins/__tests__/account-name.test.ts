import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { Dialog } from "@otterflo/ui/components/dialog";
import { ApiError } from "@/lib/http/errors";
import { CATALOG, EMAIL_CARD, HELLO_ACCOUNT, ME, TEAMS } from "./fixtures";

let role: "owner" | "admin" | "member" = "owner";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
  useNavigate: () => () => undefined,
  useRouterState: () => ({}),
  useParams: () => ({}),
  useSearch: () => ({}),
}));
// A dialog's content renders in a portal, which a static render leaves out: here it renders in place.
vi.mock("@otterflo/ui/components/dialog", async (original) => ({
  ...(await original<typeof import("@otterflo/ui/components/dialog")>()),
  DialogContent: ({ children }: { children: ReactNode }) => createElement("div", { "data-dialog-content": "" }, children),
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme", slug: "acme", role, logo: null, color: null },
    me: { user: { id: ME.id, name: ME.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-1" },
  }),
}));

const { AccountNameField, chosenName, nameAndHandle, nameError, RenameAccountDialog } = await import("../account-name");
const { WhoSignsIn } = await import("../discover/connect-dialog");
const { cardAccount } = await import("../format");
const { createPluginsApi, pluginKeys } = await import("../api");
const { queryKeys } = await import("@/lib/api/queries");

const teams = Object.values(TEAMS).map((team, index) => ({ ...team, key: team.name.slice(0, 3).toUpperCase(), color: "indigo", icon: "home", rootId: `root-${index}`, isGeneral: index === 0, memberCount: 3, isMember: true }));

function render(element: ReturnType<typeof createElement>, seed: (client: QueryClient) => void = () => undefined): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(queryKeys.teams("ws-1"), teams);
  seed(client);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
}

const taken = new ApiError("api", 409, "conflict", "Another LinkedIn account here is already called “Sam's LinkedIn”. Pick another name.", { error: { code: "conflict", field: "name", reason: "name_taken" } });

describe("an account's own name", () => {
  it("takes the API's words about a name, and leaves other errors to the dialog", () => {
    expect(nameError(taken)).toBe("Another LinkedIn account here is already called “Sam's LinkedIn”. Pick another name.");
    expect(nameError(new ApiError("api", 400, "invalid", "Paste the whole key: it has no spaces.", { error: { field: "apiKey" } }))).toBeNull();
    expect(nameError(new Error("offline"))).toBeNull();
  });

  it("sends a name only when the person changed the one it started with", () => {
    expect(chosenName(null, "Sam's LinkedIn")).toBeUndefined();
    expect(chosenName("  Sam's   LinkedIn ", "Sam's LinkedIn")).toBeUndefined();
    expect(chosenName("Acme careers", "Acme LinkedIn")).toBe("Acme careers");
    // A blank one goes, so the API says what's wrong.
    expect(chosenName("", "Acme LinkedIn")).toBe("");
  });

  it("labels an account by its name, then its handle when that says more", () => {
    expect(nameAndHandle({ name: "Acme support inbox", handle: "hello@acme.example" })).toBe("Acme support inbox · hello@acme.example");
    expect(nameAndHandle({ name: "hello@acme.example", handle: "HELLO@acme.example" })).toBe("hello@acme.example");
    expect(nameAndHandle({ name: "Acme Notion" })).toBe("Acme Notion");
  });

  it("names the account a write card goes through, and an older card's as before", () => {
    expect(cardAccount(EMAIL_CARD)).toBe("Acme support inbox · hello@acme.example");
    expect(cardAccount({ ...EMAIL_CARD, account: { ...EMAIL_CARD.account, name: "hello@acme.example", handle: undefined } })).toBe("Email (IMAP) · hello@acme.example");
  });

  it("renames through the account's PATCH", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const api = createPluginsApi(async <T,>(method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {} as T;
    });
    await api.update("acc-hello", { name: "Acme support" });
    await api.defaultName("ws-1", "linkedin", "me");
    expect(calls).toEqual([
      { method: "PATCH", path: "/v1/plugins/accounts/acc-hello", body: { name: "Acme support" } },
      { method: "GET", path: "/v1/workspaces/ws-1/plugins/accounts/default-name?provider=linkedin&owner=me", body: undefined },
    ]);
  });
});

describe("the connect dialogs' Name field", () => {
  const field = (props: Partial<Parameters<typeof AccountNameField>[0]>, suggested = { name: "Sam's LinkedIn", taken: false }) =>
    render(createElement(AccountNameField, { workspaceId: "ws-1", provider: "linkedin", owner: "me", value: null, error: null, onChange: () => undefined, ...props }), (client) =>
      client.setQueryData(pluginKeys.defaultName("ws-1", "linkedin", "me"), suggested),
    );

  it("starts with the default name, and says agents find it by its name", () => {
    const html = field({});
    expect(html).toContain(">Name</label>");
    expect(html).toContain('value="Sam&#x27;s LinkedIn"');
    expect(html).toContain("Agents find it by this name.");
  });

  it("says when the default is taken that the handle is added", () => {
    expect(field({}, { name: "Sam's LinkedIn", taken: true })).toContain("You have one by this name, so its handle is added once it connects.");
  });

  it("keeps what the person typed, and shows the API's words under it", () => {
    const html = field({ value: "Sam's LinkedIn", error: nameError(taken) });
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain("Another LinkedIn account here is already called “Sam&#x27;s LinkedIn”. Pick another name.");
  });

  it("shows in Discover's connect dialog (P14) for the shared account, named for the workspace", () => {
    const entry = { ...CATALOG.entries.find((candidate) => candidate.provider === "notion")!, kind: "account" as const };
    const html = render(
      createElement(Dialog, { open: true }, createElement(WhoSignsIn, { entry, keyed: false, busy: false, problem: null, onContinue: () => undefined })),
      (client) => {
        client.setQueryData(pluginKeys.defaultName("ws-1", "notion", "workspace"), { name: "Acme Notion", taken: false });
        client.setQueryData(pluginKeys.app("ws-1", "notion"), null);
      },
    );
    expect(html).toContain(">Name</label>");
    expect(html).toContain('value="Acme Notion"');
  });
});

describe("Rename on the account page", () => {
  it("opens with the account's name, its provider and handle, and Save", () => {
    const html = render(createElement(RenameAccountDialog, { account: HELLO_ACCOUNT, workspaceId: "ws-1", open: true, onOpenChange: () => undefined }));
    expect(html).toContain("Rename account");
    expect(html).toContain("Email (IMAP) · hello@acme.example. Agents find it by its name.");
    expect(html).toContain('value="Acme support inbox"');
    expect(html).toContain(">Save<");
  });
});
