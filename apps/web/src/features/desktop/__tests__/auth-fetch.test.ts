import { describe, expect, it, vi } from "vitest";
import { installDesktopAuth, isApiRequest, withBearer } from "../auth-fetch";
import { DESKTOP_EVENT } from "../bridge";
import { fakeBridge } from "./bridge.test";

const API = "http://api.otterflo.localhost:4300";
const PAGE = "http://app.otterflo.localhost:4300/w/fernway";

describe("the active account's token on API calls", () => {
  it("only for the product API's origin", () => {
    expect(isApiRequest(`${API}/v1/me`, API, PAGE)).toBe(true);
    expect(isApiRequest("http://storage.otterflo.localhost:4300/v1/tree", API, PAGE)).toBe(false);
    expect(isApiRequest("/assets/app.js", API, PAGE)).toBe(false);
    expect(isApiRequest("not a url ::", API, "about:blank")).toBe(false);
  });

  it("adds the header, drops cookies and keeps a header the caller set", () => {
    const init = withBearer({ method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include" }, "Bearer ofd_abc");
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toBe("Bearer ofd_abc");
    expect(headers.get("content-type")).toBe("application/json");
    expect(init.credentials).toBe("omit");
    expect(init.method).toBe("POST");
    const own = withBearer({ headers: { Authorization: "Bearer ofk_key" } }, "Bearer ofd_abc");
    expect(new Headers(own.headers).get("authorization")).toBe("Bearer ofk_key");
    expect(new Headers(withBearer(undefined, null).headers).has("authorization")).toBe(false);
  });

  it("wraps fetch: API calls carry the token, asked again after an account change", async () => {
    const calls: { url: string; headers: Headers; credentials?: RequestCredentials }[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : null;
      calls.push({
        url: request ? request.url : String(input),
        headers: new Headers(request ? request.headers : init?.headers),
        credentials: request ? request.credentials : init?.credentials,
      });
      return new Response("{}");
    });
    const win = Object.assign(new EventTarget(), { fetch: fetchImpl, location: { href: PAGE } }) as unknown as Window;
    let token = "Bearer ofd_one";
    const authHeader = vi.fn(async () => token);
    installDesktopAuth(fakeBridge({ authHeader }), API, win);

    await win.fetch(`${API}/v1/me`, { credentials: "include" });
    await win.fetch(`${API}/v1/workspaces`);
    await win.fetch("http://storage.otterflo.localhost:4300/v1/tree");
    expect(authHeader).toHaveBeenCalledTimes(1);
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer ofd_one");
    expect(calls[0]!.credentials).toBe("omit");
    expect(calls[2]!.headers.has("authorization")).toBe(false);

    token = "Bearer ofd_two";
    win.dispatchEvent(new CustomEvent(DESKTOP_EVENT, { detail: { what: "accounts", active: "u2" } }));
    await win.fetch(new Request(`${API}/v1/me`, { headers: { Accept: "application/json" } }));
    expect(authHeader).toHaveBeenCalledTimes(2);
    expect(calls[3]!.headers.get("authorization")).toBe("Bearer ofd_two");
    expect(calls[3]!.headers.get("accept")).toBe("application/json");
  });
});
