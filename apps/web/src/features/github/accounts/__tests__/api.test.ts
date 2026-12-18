import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http/errors";
import type { GithubAccount } from "../types";

vi.mock("@/lib/api", () => ({ api: { request: vi.fn() } }));
/** The person's events (stream D's): the handlers each type got. */
const handlers = new Map<string, () => void>();
vi.mock("@/lib/live/me-events", () => ({ useMeEvent: (type: string, handler: () => void) => void handlers.set(type, handler) }));

const { api } = await import("@/lib/api");
const { githubAccountKeys, githubAccountQuery, startGithubConnect, useGithubAccount } = await import("../api");
const request = vi.mocked(api.request);

const ACCOUNT: GithubAccount = { available: true, reason: null, provider: "direct", connection: null };

beforeEach(() => {
  request.mockReset();
  handlers.clear();
});

describe("the account's calls", () => {
  it("reads GET /v1/me/github", async () => {
    request.mockResolvedValue(ACCOUNT);
    const client = new QueryClient();
    await expect(client.fetchQuery(githubAccountQuery())).resolves.toEqual(ACCOUNT);
    expect(request).toHaveBeenCalledExactlyOnceWith("GET", "/v1/me/github");
  });

  it("Connect asks for the address with where to come back, then goes there", async () => {
    request.mockResolvedValue({ url: "https://github.com/login/oauth/authorize?client_id=Iv1.acme&state=s1" });
    const assign = vi.fn();
    const onError = vi.fn();
    await expect(startGithubConnect("/w/acme/settings/connected-accounts", { assign, onError })).resolves.toBe(true);
    expect(request).toHaveBeenCalledExactlyOnceWith("POST", "/v1/me/github/connect", { returnTo: "/w/acme/settings/connected-accounts" });
    expect(assign).toHaveBeenCalledExactlyOnceWith("https://github.com/login/oauth/authorize?client_id=Iv1.acme&state=s1");
    expect(onError).not.toHaveBeenCalled();
  });

  it("Connect goes nowhere when sign-in isn't available, and says why", async () => {
    const refused = new ApiError("api", 503, "unavailable", "GitHub sign-in isn't available on this server.");
    request.mockRejectedValue(refused);
    const assign = vi.fn();
    const onError = vi.fn();
    await expect(startGithubConnect("/w/acme/code/pulls/318", { assign, onError })).resolves.toBe(false);
    expect(assign).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledExactlyOnceWith(refused);
  });
});

describe("useGithubAccount", () => {
  it("reads the account again when github.account.updated arrives", () => {
    const client = new QueryClient();
    client.setQueryData(githubAccountKeys.account(), ACCOUNT);
    let seen: GithubAccount | undefined;
    function Probe() {
      seen = useGithubAccount().data;
      return null;
    }
    renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Probe)));
    expect(seen).toEqual(ACCOUNT);
    expect(client.getQueryState(githubAccountKeys.account())?.isInvalidated).toBe(false);
    handlers.get("github.account.updated")!();
    expect(client.getQueryState(githubAccountKeys.account())?.isInvalidated).toBe(true);
  });

  it("keeps its keys under one root, which the event invalidates", () => {
    expect(githubAccountKeys.all).toEqual(["me", "github"]);
    expect(githubAccountKeys.account().slice(0, 2)).toEqual([...githubAccountKeys.all]);
  });
});
