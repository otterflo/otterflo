import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StorageToken } from "@/lib/api/types";
import { storageToken } from "@/test/fixtures";
import { decodeJwtClaims, StorageTokenManager, toCredentials } from "../token-manager";

const START = Date.parse("2026-11-21T12:00:00.000Z");
const MINUTE = 60_000;

/** A token endpoint that issues ten-minute tokens numbered t1, t2, … */
function tokenEndpoint() {
  let issued = 0;
  return vi.fn(async (): Promise<StorageToken> => storageToken(Date.now(), 600, `t${++issued}`));
}

const jti = (token: string) => decodeJwtClaims(token)?.jti;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("storage token manager", () => {
  it("reuses a token until a minute before it expires", async () => {
    const fetchToken = tokenEndpoint();
    const tokens = new StorageTokenManager({ fetchToken, autoRefresh: false });

    const first = await tokens.getToken();
    expect(jti(first.token)).toBe("t1");
    expect(first.expiresAt).toBe(START + 10 * MINUTE);
    expect(first.refreshAt).toBe(START + 9 * MINUTE);
    expect(first.storageUrl).toBe("http://localhost:4303");

    vi.setSystemTime(START + 9 * MINUTE - 1);
    expect(jti((await tokens.getToken()).token)).toBe("t1");
    expect(fetchToken).toHaveBeenCalledTimes(1);

    vi.setSystemTime(START + 9 * MINUTE);
    expect(jti((await tokens.getToken()).token)).toBe("t2");
    expect(fetchToken).toHaveBeenCalledTimes(2);
  });

  it("refreshes in the background a minute before expiry", async () => {
    const fetchToken = tokenEndpoint();
    const tokens = new StorageTokenManager({ fetchToken });
    const seen = vi.fn();
    tokens.subscribe(seen);

    await tokens.getToken();
    await vi.advanceTimersByTimeAsync(9 * MINUTE - 1);
    expect(fetchToken).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(fetchToken).toHaveBeenCalledTimes(2);
    expect(jti(tokens.current!.token)).toBe("t2");
    expect(seen).toHaveBeenCalledTimes(2);

    // The next one is scheduled from the new token.
    await vi.advanceTimersByTimeAsync(9 * MINUTE);
    expect(fetchToken).toHaveBeenCalledTimes(3);
    tokens.dispose();
  });

  it("shares one request between concurrent callers", async () => {
    let resolve!: (token: StorageToken) => void;
    const fetchToken = vi.fn(() => new Promise<StorageToken>((r) => (resolve = r)));
    const tokens = new StorageTokenManager({ fetchToken, autoRefresh: false });

    const calls = [tokens.getToken(), tokens.getToken(), tokens.refresh()];
    resolve(storageToken(START));
    const results = await Promise.all(calls);
    expect(fetchToken).toHaveBeenCalledTimes(1);
    expect(new Set(results.map((r) => r.token)).size).toBe(1);
  });

  it("drops a rejected token, but not one that already replaced it", async () => {
    const fetchToken = tokenEndpoint();
    const tokens = new StorageTokenManager({ fetchToken, autoRefresh: false });
    const t1 = await tokens.getToken();

    tokens.invalidate(t1.token);
    const t2 = await tokens.getToken();
    expect(jti(t2.token)).toBe("t2");

    // A late 401 for t1 must not throw away t2.
    tokens.invalidate(t1.token);
    expect(tokens.current?.token).toBe(t2.token);
    expect((await tokens.getToken()).token).toBe(t2.token);
    expect(fetchToken).toHaveBeenCalledTimes(2);
  });

  it("retries a failed background refresh while the token still works", async () => {
    const fetchToken = vi
      .fn<() => Promise<StorageToken>>()
      .mockImplementationOnce(async () => storageToken(Date.now(), 600, "t1"))
      .mockRejectedValueOnce(new Error("API down"))
      .mockImplementation(async () => storageToken(Date.now(), 600, "t3"));
    const tokens = new StorageTokenManager({ fetchToken });
    await tokens.getToken();

    await vi.advanceTimersByTimeAsync(9 * MINUTE);
    expect(fetchToken).toHaveBeenCalledTimes(2);
    expect(jti(tokens.current!.token)).toBe("t1");

    // Retries within the remaining minute (after 30 s at most).
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchToken).toHaveBeenCalledTimes(3);
    expect(jti(tokens.current!.token)).toBe("t3");
    tokens.dispose();
  });

  it("passes a failed fetch to the caller and tries again on the next call", async () => {
    const fetchToken = vi
      .fn<() => Promise<StorageToken>>()
      .mockRejectedValueOnce(new Error("API down"))
      .mockImplementation(async () => storageToken(Date.now()));
    const tokens = new StorageTokenManager({ fetchToken, autoRefresh: false });
    await expect(tokens.getToken()).rejects.toThrow("API down");
    await expect(tokens.getToken()).resolves.toMatchObject({ storageUrl: "http://localhost:4303" });
  });

  it("stops refreshing once disposed", async () => {
    const fetchToken = tokenEndpoint();
    const tokens = new StorageTokenManager({ fetchToken });
    await tokens.getToken();
    tokens.dispose();
    await vi.advanceTimersByTimeAsync(20 * MINUTE);
    expect(fetchToken).toHaveBeenCalledTimes(1);
    await expect(tokens.getToken()).rejects.toThrow(/disposed/);
  });
});

describe("token expiry on this device's clock", () => {
  it("counts the token's lifetime from the request, so a wrong device clock doesn't matter", () => {
    // The server clock is an hour ahead of this device.
    const serverNow = START + 60 * MINUTE;
    const credentials = toCredentials(storageToken(serverNow), START);
    expect(credentials.expiresAt).toBe(START + 10 * MINUTE);
    expect(credentials.refreshAt).toBe(START + 9 * MINUTE);
  });

  it("falls back to expiresAt when the token has no readable claims", () => {
    const credentials = toCredentials(
      { token: "opaque", expiresAt: new Date(START + 10 * MINUTE).toISOString(), storageUrl: "http://s/" },
      START,
    );
    expect(credentials.expiresAt).toBe(START + 10 * MINUTE);
    expect(credentials.storageUrl).toBe("http://s");
  });

  it("refreshes short-lived tokens halfway through, never in a loop", () => {
    const credentials = toCredentials(storageToken(START, 40), START);
    expect(credentials.refreshAt).toBe(START + 20_000);
  });

  it("uses the fallback storage URL when the API sends none", () => {
    const raw = { ...storageToken(START), storageUrl: "" };
    expect(toCredentials(raw, START, MINUTE, "http://storage.otterflo.localhost:4300/").storageUrl).toBe(
      "http://storage.otterflo.localhost:4300",
    );
  });

  it("reads JWT claims without verifying them", () => {
    expect(decodeJwtClaims(storageToken(START).token)).toMatchObject({ aud: "otterflo-storage", sub: "u_priya" });
    expect(decodeJwtClaims("not-a-jwt")).toBeNull();
    expect(decodeJwtClaims("a.%%%.c")).toBeNull();
  });
});
