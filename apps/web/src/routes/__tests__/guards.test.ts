import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/api/queries";
import type { Me } from "@/lib/api/types";
import { ApiError } from "@/lib/http/errors";
import { loadMe } from "../guards";

const signedOut = () => new ApiError("api", 401, "unauthorized", "Sign in.");
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("loadMe", () => {
  it("is null signed out, and a fresh signed-out answer stands without asking again", async () => {
    const me = vi.spyOn(api, "me").mockRejectedValue(signedOut());
    const queryClient = client();
    expect(await loadMe(queryClient)).toBeNull();
    expect(me).toHaveBeenCalledTimes(1);
    // A hover preloads a sign-in link's route: the guard runs again, and the query stays as it was (no pending flash).
    expect(await loadMe(queryClient)).toBeNull();
    expect(me).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryState(queryKeys.me)?.status).toBe("error");
  });

  it("asks again once signing in removes the answer, or when it's older than a minute", async () => {
    const person = { user: { id: "u1", email: "alex@acme.example" }, workspaces: [] } as unknown as Me;
    const me = vi.spyOn(api, "me").mockRejectedValueOnce(signedOut()).mockResolvedValueOnce(person).mockRejectedValue(signedOut());
    const queryClient = client();
    expect(await loadMe(queryClient)).toBeNull();
    queryClient.removeQueries({ queryKey: queryKeys.me });
    expect(await loadMe(queryClient)).toEqual(person);
    expect(me).toHaveBeenCalledTimes(2);

    queryClient.removeQueries({ queryKey: queryKeys.me });
    vi.useFakeTimers({ toFake: ["Date"] });
    expect(await loadMe(queryClient)).toBeNull();
    vi.setSystemTime(Date.now() + 61_000);
    expect(await loadMe(queryClient)).toBeNull();
    expect(me).toHaveBeenCalledTimes(4);
  });

  it("throws other failures", async () => {
    vi.spyOn(api, "me").mockRejectedValue(new ApiError("api", 500, "internal", "Broken."));
    await expect(loadMe(client())).rejects.toThrow("Broken.");
  });
});
