import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakePullApi, fakeState, PAGE_READY, WHERE } from "@/features/github/pull/fixtures";
import { ApiError } from "@/lib/http/errors";

const events = vi.hoisted(() => new Map<string, (data: unknown) => void>());
vi.mock("@/lib/api", () => ({ api: {} }));
vi.mock("@/lib/live/me-events", () => ({ useMeEvent: (type: string, handler: (data: unknown) => void) => void events.set(type, handler), useMeEventsConnected: () => true }));
vi.mock("@/shell/page-top", () => ({ PageTop: ({ children }: { children: ReactNode }) => createElement("header", null, children) }));
vi.mock("@tanstack/react-router", async (original) => ({ ...(await original<object>()), Link: ({ children }: { children?: ReactNode }) => createElement("a", null, children) }));

const { PullApiContext, pullKeys } = await import("@/features/github/pull/api");
const { WithPull } = await import("../change-page");

const { workspaceId, mountId, number } = WHERE;
const pull = (client: QueryClient) =>
  renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(PullApiContext.Provider, { value: createFakePullApi(fakeState(PAGE_READY)) }, createElement(WithPull, { workspaceId, mountId, number, children: ({ page, repo }) => `${page.title} in ${repo}` })),
    ),
  );
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'").replace(/\s+/g, " ").trim();

afterEach(() => {
  events.clear();
  vi.unstubAllGlobals();
});

describe("reading a pull request", () => {
  const read = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
    client.setQueryData(pullKeys.page(workspaceId, mountId, number), PAGE_READY);
    return client;
  };

  it("hands it to the page with its repository's own name", () => {
    expect(pull(read())).toBe("Return Retry-After on rate-limited responses in api");
  });

  it("reads again only what an event names, later when the window is hidden, and who is reading when their GitHub account changed", () => {
    const client = read();
    pull(client);
    const again = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
    const updated = events.get("github.pull.updated")!;
    updated({ workspaceId, mountId, number, parts: ["checks"] });
    expect(again.mock.calls.map(([filters]) => [filters?.queryKey?.at(-1), filters?.refetchType])).toEqual([
      ["checks", "active"],
      ["page", "active"],
    ]);
    again.mockClear();
    vi.stubGlobal("document", { visibilityState: "hidden" });
    updated({ workspaceId, mountId, number, parts: ["threads"] });
    expect(again.mock.calls.map(([filters]) => filters?.refetchType)).toEqual(["none", "none"]);
    again.mockClear();
    updated({ workspaceId, mountId, number: 77, parts: ["threads"] });
    expect(again).not.toHaveBeenCalled();
    events.get("github.account.updated")!({});
    expect(again.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([pullKeys.page(workspaceId, mountId, number)]);
  });

  const failed = async (error: ApiError) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } });
    await client.prefetchQuery({ queryKey: pullKeys.page(workspaceId, mountId, number), queryFn: () => Promise.reject(error) });
    return words(pull(client));
  };

  it("says that it isn't here anymore, and leads to the ones that are", async () => {
    expect(await failed(new ApiError("api", 404, "not_found", "Not found"))).toMatch(/This page isn’t here anymore .* Open changes$/);
  });

  it("says in the server's words why it can't be read, with a way to try again", async () => {
    expect(await failed(new ApiError("api", 503, "unavailable", "GitHub isn't connected for acme/api right now."))).toMatch(/This change didn't load GitHub isn't connected for acme\/api right now\. Try again$/);
  });
});
