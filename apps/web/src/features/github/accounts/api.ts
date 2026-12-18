/*
 * What the person's GitHub account reads and changes through the product API
 * (contracts/github-accounts.md, "REST (product API)"), and the hooks Settings › Connected
 * accounts and the pull request page use.
 */
import { useCallback, useEffect, useState } from "react";
import { queryOptions, useMutation, useQuery, useQueryClient, type QueryClient, type UseQueryResult } from "@tanstack/react-query";
import { toast } from "@otterflo/ui/components/sonner";
import { api } from "@/lib/api";
import { useMeEvent } from "@/lib/live/me-events";
import type { GithubAccount } from "./types";

const ME_GITHUB = "/v1/me/github";

export const githubAccountKeys = {
  all: ["me", "github"] as const,
  account: () => [...githubAccountKeys.all, "account"] as const,
};

/** `GET /v1/me/github`. */
export const githubAccountQuery = () =>
  queryOptions({
    queryKey: githubAccountKeys.account(),
    queryFn: () => api.request<GithubAccount>("GET", ME_GITHUB),
  });

/** `POST /v1/me/github/connect`: GitHub's address (or Otterflo Cloud's confirmation page) to go to. */
export function requestGithubConnect(returnTo: string): Promise<{ url: string }> {
  return api.request<{ url: string }>("POST", `${ME_GITHUB}/connect`, { returnTo });
}

/** `DELETE /v1/me/github`: the token is revoked and the link goes. */
export function disconnectGithub(): Promise<void> {
  return api.request<void>("DELETE", ME_GITHUB);
}

/** After a disconnect: no connection right away, then the server's word. */
export function disconnectMutation(queryClient: QueryClient) {
  return {
    mutationFn: disconnectGithub,
    onSuccess: () => {
      queryClient.setQueryData<GithubAccount>(githubAccountKeys.account(), (current) => (current ? { ...current, connection: null } : current));
      void queryClient.invalidateQueries({ queryKey: githubAccountKeys.all });
    },
  };
}

/**
 * Asks for the address and goes there. A refusal (`503 unavailable`) says so and reads the account
 * again, so the card shows why.
 */
export async function startGithubConnect(
  returnTo: string,
  deps: { assign: (url: string) => void; onError: (error: unknown) => void },
): Promise<boolean> {
  try {
    const { url } = await requestGithubConnect(returnTo);
    deps.assign(url);
    return true;
  } catch (error) {
    deps.onError(error);
    return false;
  }
}

/**
 * The person's GitHub account, `GET /v1/me/github`. It reads again when `github.account.updated`
 * arrives (a sign-in, a disconnect, a revoke, or a refresh that ended it).
 */
export function useGithubAccount(): UseQueryResult<GithubAccount, Error> {
  const queryClient = useQueryClient();
  const refresh = useCallback(() => void queryClient.invalidateQueries({ queryKey: githubAccountKeys.all }), [queryClient]);
  useMeEvent("github.account.updated", refresh);
  return useQuery(githubAccountQuery());
}

/**
 * Connect GitHub: `start(returnTo)` asks for GitHub's address and goes there. `pending` stays on
 * until the browser has left, so the button keeps its spinner.
 */
export function useConnectGithub(): { start: (returnTo: string) => void; pending: boolean } {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  // Back from GitHub with the browser's Back button: the page comes back as it was left, spinner and all.
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(false);
    };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);
  const start = useCallback(
    (returnTo: string) => {
      setPending(true);
      void startGithubConnect(returnTo, {
        assign: (url) => window.location.assign(url),
        onError: (error) => {
          setPending(false);
          toast.error("Couldn't connect GitHub", { description: error instanceof Error ? error.message : undefined });
          void queryClient.invalidateQueries({ queryKey: githubAccountKeys.all });
        },
      });
    },
    [queryClient],
  );
  return { start, pending };
}

/** Disconnect: `DELETE /v1/me/github`. */
export function useDisconnectGithub() {
  const queryClient = useQueryClient();
  return useMutation(disconnectMutation(queryClient));
}
