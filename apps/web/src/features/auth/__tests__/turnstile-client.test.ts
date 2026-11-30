import { describe, expect, it, vi } from "vitest";
import { loadTurnstile, TURNSTILE_SCRIPT_URL, turnstileHeaders, TurnstileWidget, type ScriptHost, type TurnstileApi } from "../turnstile-client";

function fakeApi() {
  let options: Parameters<TurnstileApi["render"]>[1] | undefined;
  const api: TurnstileApi = {
    render: vi.fn((_container, given) => {
      options = given;
      return "widget-1";
    }),
    reset: vi.fn(),
    remove: vi.fn(),
  };
  return { api, solve: (token: string) => options!.callback!(token), expire: () => options!["expired-callback"]!(), options: () => options };
}

function fakeHost() {
  const scripts: Array<{ src: string; onload: (() => void) | null; onerror: (() => void) | null }> = [];
  const host: ScriptHost = {
    document: {
      createElement: () => {
        const script = { src: "", async: false, defer: false, onload: null, onerror: null };
        return script;
      },
      head: { appendChild: (node) => scripts.push(node as (typeof scripts)[number]) },
    },
  };
  return { host, scripts };
}

describe("loadTurnstile", () => {
  it("adds Cloudflare's script once, from challenges.cloudflare.com only, and resolves with its API", async () => {
    const { host, scripts } = fakeHost();
    const first = loadTurnstile(host);
    const second = loadTurnstile(host);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]!.src).toBe(TURNSTILE_SCRIPT_URL);
    expect(new URL(scripts[0]!.src).origin).toBe("https://challenges.cloudflare.com");
    const { api } = fakeApi();
    host.turnstile = api;
    scripts[0]!.onload!();
    expect(await first).toBe(api);
    expect(await second).toBe(api);
    expect(await loadTurnstile(host)).toBe(api);
  });

  it("can try again after a load that failed", async () => {
    const { host, scripts } = fakeHost();
    const failed = loadTurnstile(host);
    scripts[0]!.onerror!();
    await expect(failed).rejects.toThrow("didn't load");
    void loadTurnstile(host).catch(() => undefined);
    expect(scripts).toHaveLength(2);
  });
});

describe("TurnstileWidget", () => {
  it("renders with the site key, unseen unless Cloudflare needs the person", () => {
    const { api, options } = fakeApi();
    new TurnstileWidget(api, {} as HTMLElement, "site-key");
    expect(options()).toMatchObject({ sitekey: "site-key", appearance: "interaction-only" });
  });

  it("hands each token over once and asks for the next", () => {
    const { api, solve, expire } = fakeApi();
    const ready = vi.fn();
    const widget = new TurnstileWidget(api, {} as HTMLElement, "site-key", ready);
    expect(widget.take()).toBeNull();
    solve("token-1");
    expect(ready).toHaveBeenLastCalledWith(true);
    expect(widget.take()).toBe("token-1");
    expect(api.reset).toHaveBeenCalledWith("widget-1");
    expect(widget.take()).toBeNull();
    solve("token-2");
    expire();
    expect(widget.take()).toBeNull();
    widget.remove();
    expect(api.remove).toHaveBeenCalledWith("widget-1");
  });
});

describe("turnstileHeaders", () => {
  it("sends the token in x-turnstile-token, and nothing without one", () => {
    expect(turnstileHeaders("token-1")).toEqual({ "x-turnstile-token": "token-1" });
    expect(turnstileHeaders(null)).toBeUndefined();
    expect(turnstileHeaders(undefined)).toBeUndefined();
  });
});
