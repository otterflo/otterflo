import { describe, expect, it } from "vitest";
import { lockDown, REMOVED_GLOBALS } from "../lockdown";

describe("lockDown", () => {
  it("removes the network, nested workers and storage from the scope and its prototypes", () => {
    const proto = { fetch: () => "fetched", importScripts: () => undefined, WebAssembly: {} };
    const scope = Object.assign(Object.create(proto) as Record<string, unknown>, {
      XMLHttpRequest: class {},
      WebSocket: class {},
      Worker: class {},
      indexedDB: {},
      postMessage: () => undefined,
      navigator: { userAgent: "test", storage: {} },
    });
    lockDown(scope);
    for (const name of REMOVED_GLOBALS) expect(scope[name], name).toBeUndefined();
    expect(scope.WebAssembly).toBeDefined();
    expect(scope.postMessage).toBeDefined();
    expect((scope.navigator as Record<string, unknown>).storage).toBeUndefined();
  });

  it("shadows one it can't delete", () => {
    const proto = {};
    Object.defineProperty(proto, "fetch", { value: () => "fetched", configurable: false });
    const scope = Object.create(proto) as Record<string, unknown>;
    lockDown(scope);
    expect(scope.fetch).toBeUndefined();
    expect(() => {
      "use strict";
      scope.fetch = () => "again";
    }).toThrow();
  });
});
