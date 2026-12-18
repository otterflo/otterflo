import { describe, expect, it, vi } from "vitest";
import type { GithubAccount } from "../types";

vi.mock("@/lib/api", () => ({ api: { request: vi.fn() } }));

const { readComingBack, takeGithubComingBack, withoutComingBack } = await import("../coming-back");

const CONNECTED: GithubAccount = {
  available: true,
  reason: null,
  provider: "direct",
  connection: {
    login: "alexmorgan",
    name: "Alex Morgan",
    avatarUrl: null,
    githubUserId: "583231",
    connectedAt: "2026-12-17T12:00:00Z",
    status: "active",
    statusReason: null,
  },
};
const ORIGIN = "https://otterflo.acme.example";

/** A page at `path`, whose address `replace` changes, with toasts recorded. */
function page(path: string, account: () => Promise<GithubAccount> = () => Promise.resolve(CONNECTED)) {
  let href = `${ORIGIN}${path}`;
  const deps = {
    href: () => href,
    replace: vi.fn((next: string) => {
      href = `${ORIGIN}${next}`;
    }),
    account: vi.fn(account),
    notify: { success: vi.fn(), error: vi.fn() },
  };
  return { deps, address: () => href.slice(ORIGIN.length) };
}

describe("reading the address on the way back from GitHub", () => {
  it("knows connected, an error with its words, and nothing", () => {
    expect(readComingBack(`${ORIGIN}/w/acme/settings/connected-accounts?github_account=connected`)).toEqual({ kind: "connected" });
    expect(readComingBack(`${ORIGIN}/w/acme/settings/connected-accounts?github_account=error&code=denied`)).toEqual({
      kind: "error",
      message: "GitHub wasn't connected: you canceled on GitHub.",
    });
    expect(readComingBack(`${ORIGIN}/w/acme/settings/connected-accounts?github_account=error`)).toEqual({ kind: "error", message: "GitHub couldn't be connected. Try again." });
    expect(readComingBack(`${ORIGIN}/w/acme/settings/connected-accounts`)).toBeNull();
    expect(readComingBack(`${ORIGIN}/w/acme/code/pulls/318?code=abc`)).toBeNull();
  });

  it("drops only its two parameters, keeping the rest of the query and the hash", () => {
    expect(withoutComingBack(`${ORIGIN}/w/acme/settings/connected-accounts?github_account=connected`)).toBe("/w/acme/settings/connected-accounts");
    expect(withoutComingBack(`${ORIGIN}/w/acme/code/pulls/318?tab=files&github_account=error&code=expired#r12`)).toBe("/w/acme/code/pulls/318?tab=files#r12");
  });
});

describe("coming back from GitHub", () => {
  it("connected: reads the account again, says who it connected as, and cleans the address", async () => {
    const { deps, address } = page("/w/acme/settings/connected-accounts?github_account=connected");
    await takeGithubComingBack(deps);
    expect(deps.replace).toHaveBeenCalledExactlyOnceWith("/w/acme/settings/connected-accounts");
    expect(address()).toBe("/w/acme/settings/connected-accounts");
    expect(deps.account).toHaveBeenCalledTimes(1);
    expect(deps.notify.success).toHaveBeenCalledExactlyOnceWith("GitHub connected as alexmorgan");
    expect(deps.notify.error).not.toHaveBeenCalled();
  });

  it("cleans the address before the account answers, so nothing reads it twice", () => {
    const { deps, address } = page("/w/acme/code/pulls/318?github_account=connected", () => new Promise(() => undefined));
    void takeGithubComingBack(deps);
    expect(address()).toBe("/w/acme/code/pulls/318");
    expect(deps.notify.success).not.toHaveBeenCalled();
  });

  it("still says it connected when the account can't be read", async () => {
    const { deps } = page("/w/acme/settings/connected-accounts?github_account=connected", () => Promise.reject(new Error("offline")));
    await takeGithubComingBack(deps);
    expect(deps.notify.success).toHaveBeenCalledExactlyOnceWith("GitHub connected");
  });

  it("an error: says it in the error's words, reads nothing, and cleans the address", async () => {
    const cases = {
      denied: "GitHub wasn't connected: you canceled on GitHub.",
      expired: "That took too long. Connect GitHub again.",
      wrong_person: "You came back signed in as someone else. Sign in as the person who started, then connect again.",
      github_account_in_use: "That GitHub account is connected to another Otterflo account here. Disconnect it there first.",
      github_unavailable: "GitHub didn't answer. Try again in a minute.",
      failed: "GitHub couldn't be connected. Try again.",
    };
    for (const [code, words] of Object.entries(cases)) {
      const { deps, address } = page(`/w/acme/code/pulls/318?tab=checks&github_account=error&code=${code}`);
      await takeGithubComingBack(deps);
      expect(deps.notify.error, code).toHaveBeenCalledExactlyOnceWith(words);
      expect(deps.notify.success, code).not.toHaveBeenCalled();
      expect(deps.account, code).not.toHaveBeenCalled();
      expect(address(), code).toBe("/w/acme/code/pulls/318?tab=checks");
    }
  });

  it("runs once: a second caller finds nothing", async () => {
    const { deps } = page("/w/acme/settings/connected-accounts?github_account=connected");
    const first = takeGithubComingBack(deps);
    const second = takeGithubComingBack(deps);
    await first;
    expect(second).toBeNull();
    expect(deps.replace).toHaveBeenCalledTimes(1);
    expect(deps.notify.success).toHaveBeenCalledTimes(1);
  });

  it("leaves an address without its parameter alone", () => {
    const { deps } = page("/w/acme/settings/connected-accounts?code=abc");
    expect(takeGithubComingBack(deps)).toBeNull();
    expect(deps.replace).not.toHaveBeenCalled();
    expect(deps.notify.success).not.toHaveBeenCalled();
    expect(deps.notify.error).not.toHaveBeenCalled();
  });
});
