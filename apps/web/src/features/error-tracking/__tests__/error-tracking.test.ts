import { describe, expect, it, vi } from "vitest";
import { createReporter, reportBody, scrubReport } from "../reporter";
import { ErrorTracking, errorReportSettings, routeFactsOf, type ErrorTarget } from "../start";

/** A window that keeps its listeners, so a test can fire events and see who still listens. */
class FakeWindow implements ErrorTarget {
  listeners = new Map<string, Set<(event: Event) => void>>();
  addEventListener(type: string, listener: (event: Event) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: (event: Event) => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  count(): number {
    return [...this.listeners.values()].reduce((total, set) => total + set.size, 0);
  }
  fire(type: "error" | "unhandledrejection", event: Record<string, unknown>): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event as unknown as Event);
  }
}

// Fake secrets only.
const TOKEN = "ghs_FAKEfake0123456789abcdefABCDEF0123";

describe("error tracking in the web app", () => {
  it("loads nothing, sends nothing and stops listening when the server has it off", async () => {
    const target = new FakeWindow();
    const load = vi.fn();
    const tracking = new ErrorTracking();
    const started = tracking.start({ target, settings: async () => ({ enabled: false }), load });
    // An error while the app asks is held, never sent.
    target.fire("error", { error: new Error("early") });
    expect(await started).toBe(false);
    expect(load).not.toHaveBeenCalled();
    expect(target.count()).toBe(0);
    tracking.caught(new Error("a boundary's"));
    expect(load).not.toHaveBeenCalled();
  });

  it("treats a failed or missing setting as off", async () => {
    const load = vi.fn();
    expect(await new ErrorTracking().start({ target: new FakeWindow(), settings: async () => Promise.reject(new Error("offline")), load })).toBe(false);
    expect(load).not.toHaveBeenCalled();
    const notFound = vi.fn(async () => new Response("{}", { status: 404 }));
    expect(await errorReportSettings("https://api.otterflo.example", notFound as never)).toEqual({ enabled: false });
    expect(notFound).toHaveBeenCalledWith("https://api.otterflo.example/v1/error-reports/settings", { credentials: "omit" });
    const on = vi.fn(async () => new Response(JSON.stringify({ enabled: true }), { status: 200 }));
    expect(await errorReportSettings("https://api.otterflo.example", on as never)).toEqual({ enabled: true });
  });

  it("loads the reporter when it is on, sends what it held, then uncaught errors, rejections and a boundary's", async () => {
    const target = new FakeWindow();
    const reported: Array<[string, unknown]> = [];
    const load = vi.fn(async () => ({ createReporter: () => (source: string, error: unknown) => void reported.push([source, error]) }));
    const tracking = new ErrorTracking();
    const started = tracking.start({ target, settings: async () => ({ enabled: true }), load: load as never });
    const early = new Error("early");
    target.fire("error", { error: early });
    expect(await started).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);

    const late = new TypeError("late");
    target.fire("error", { error: late });
    target.fire("error", { error: null, message: "Script error." });
    target.fire("unhandledrejection", { reason: "nobody caught me" });
    tracking.caught(new Error("a boundary's"));
    expect(reported.map(([source, error]) => [source, error instanceof Error ? error.message : error])).toEqual([
      ["error", "early"],
      ["error", "late"],
      ["rejection", "nobody caught me"],
      ["boundary", "a boundary's"],
    ]);
  });
});

describe("the reporter", () => {
  it("sends the class, the scrubbed message and stack, the route's pattern and the workspace, nothing else", async () => {
    const posts: Array<{ url: string; body: Record<string, unknown> }> = [];
    const report = createReporter({
      apiUrl: "https://api.otterflo.example",
      route: () => ({ route: "/w/$workspace/shell/files/$", workspaceId: "ws_acme" }),
      post: async (url, body) => void posts.push({ url, body: JSON.parse(body) }),
    });
    const error = new TypeError(`refused ${TOKEN} for alex.morgan@acme.example`);
    error.stack = `TypeError: refused ${TOKEN}\n    at FileRow (https://app.otterflo.example/assets/index.js?token=abc123:1:2)`;
    report("error", error);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.url).toBe("https://api.otterflo.example/v1/error-reports");
    expect(Object.keys(posts[0]!.body).sort()).toEqual(["message", "name", "route", "source", "stack", "workspaceId"]);
    expect(posts[0]!.body).toMatchObject({ source: "error", name: "TypeError", route: "/w/$workspace/shell/files/$", workspaceId: "ws_acme" });
    const text = JSON.stringify(posts);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain("alex.morgan@acme.example");
    expect(text).not.toContain("abc123");
  });

  it("sends the same error once a minute, and at most 30 from one tab", () => {
    let now = 0;
    const post = vi.fn(async () => undefined);
    const report = createReporter({ apiUrl: "https://api.otterflo.example", route: () => ({ route: null, workspaceId: null }), post, clock: () => now });
    report("error", new Error("same"));
    report("error", new Error("same"));
    expect(post).toHaveBeenCalledTimes(1);
    now = 60_000;
    report("error", new Error("same"));
    expect(post).toHaveBeenCalledTimes(2);
    for (let i = 0; i < 50; i += 1) report("error", new Error(`different ${i}`));
    expect(post).toHaveBeenCalledTimes(30);
  });

  it("describes what was thrown that isn't an error, and clips long text", () => {
    expect(reportBody("rejection", { code: 7 }, { route: null, workspaceId: "not an id!" })).toMatchObject({ name: "object", message: '{"code":7}', stack: null, workspaceId: null });
    expect(scrubReport("x".repeat(5_000), 100)).toHaveLength(100);
  });

  it("reads the route's pattern and the open workspace from the router's matches", () => {
    expect(
      routeFactsOf([
        { routeId: "__root__" },
        { routeId: "/w/$workspace", context: { gate: { kind: "member", workspaceId: "ws_acme" } } },
        { routeId: "/w/$workspace/shell/files/$" },
      ]),
    ).toEqual({ route: "/w/$workspace/shell/files/$", workspaceId: "ws_acme" });
    expect(routeFactsOf([{ routeId: "/sign-in" }])).toEqual({ route: "/sign-in", workspaceId: null });
  });
});
