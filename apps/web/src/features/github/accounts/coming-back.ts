/*
 * Back from GitHub (contracts/github-accounts.md, "Web", "Coming back"): the API sends the browser
 * to `<returnTo>?github_account=connected` or `?github_account=error&code=<code>`. The page reads
 * it once, says so in a toast and drops the two parameters from the address, replacing the
 * history entry. Settings › Connected accounts, the pull request bar and the repo page's Pull
 * requests tab, the places a connect starts from, all run it; whichever runs first takes it.
 */
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@otterflo/ui/components/sonner";
import { githubAccountQuery } from "./api";
import type { GithubAccount } from "./types";
import { callbackErrorText } from "./words";

const PARAM = "github_account";
const CODE = "code";

export type GithubComingBack = { kind: "connected" } | { kind: "error"; message: string };

/** What the address says about a connect that just ended, or null when it says nothing. */
export function readComingBack(href: string): GithubComingBack | null {
  const url = new URL(href);
  const value = url.searchParams.get(PARAM);
  if (value === "connected") return { kind: "connected" };
  if (value === "error") return { kind: "error", message: callbackErrorText(url.searchParams.get(CODE)) };
  return null;
}

/** The address without `github_account` and its `code`: path, the rest of the query and the hash. */
export function withoutComingBack(href: string): string {
  const url = new URL(href);
  url.searchParams.delete(PARAM);
  url.searchParams.delete(CODE);
  const query = url.searchParams.toString();
  return `${url.pathname}${query ? `?${query}` : ""}${url.hash}`;
}

export interface ComingBackDeps {
  /** The address now (read when called, so a second call sees the cleaned one). */
  href: () => string;
  /** Replaces the history entry's address. */
  replace: (path: string) => void;
  /** The account read again from the server. */
  account: () => Promise<GithubAccount>;
  notify: { success: (text: string) => void; error: (text: string) => void };
}

/**
 * Takes the address's answer once: cleans the address at once (so nothing reads it twice), then
 * says "GitHub connected as alexmorgan" once the account has been read again, or the error's words.
 * Null when there was nothing to take.
 */
export function takeGithubComingBack(deps: ComingBackDeps): Promise<void> | null {
  const href = deps.href();
  const back = readComingBack(href);
  if (!back) return null;
  deps.replace(withoutComingBack(href));
  if (back.kind === "error") {
    deps.notify.error(back.message);
    return Promise.resolve();
  }
  return deps.account().then(
    (account) => deps.notify.success(account.connection ? `GitHub connected as ${account.connection.login}` : "GitHub connected"),
    () => deps.notify.success("GitHub connected"),
  );
}

// Once per page load: coming back from GitHub always loads the page anew.
let taken = false;

/** Runs `takeGithubComingBack` once in the page's life, from whichever caller mounts first. */
export function useGithubComingBack(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (taken) return;
    const result = takeGithubComingBack({
      href: () => window.location.href,
      // The router's history listens to replaceState, so its location follows.
      replace: (path) => window.history.replaceState(window.history.state, "", path),
      account: () => queryClient.fetchQuery({ ...githubAccountQuery(), staleTime: 0 }),
      notify: { success: (text) => toast.success(text), error: (text) => toast.error(text) },
    });
    if (result) taken = true;
  }, [queryClient]);
}
