import { onlineManager } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isOnline, isOnThisComputer, onConnectionChange } from "../online";

/* Whether there is a way to the server: the browser's word for it, but for a server on this computer. */

describe("the connection to the server", () => {
  afterEach(() => onlineManager.setOnline(true));

  it("knows a server on this computer, which needs no network", () => {
    for (const url of ["http://localhost:4302", "http://127.0.0.1:4302", "http://[::1]:4302", "http://api.localhost"]) expect(isOnThisComputer(url)).toBe(true);
    for (const url of ["https://api.acme.example", "https://localhost.acme.example", "http://192.168.1.20:4302"]) expect(isOnThisComputer(url)).toBe(false);
    // The tests' own server is one.
    onlineManager.setOnline(false);
    expect(isOnline()).toBe(true);
  });

  it("goes by the browser for one elsewhere, and tells when that changes", async () => {
    vi.resetModules();
    vi.doMock("@/env", () => ({ env: { apiUrl: "https://api.acme.example" } }));
    const { onlineManager: manager } = await import("@tanstack/react-query");
    const elsewhere = await import("../online");
    const heard = vi.fn();
    const stop = elsewhere.onConnectionChange(heard);
    manager.setOnline(false);
    expect(elsewhere.isOnline()).toBe(false);
    manager.setOnline(true);
    expect(elsewhere.isOnline()).toBe(true);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    manager.setOnline(false);
    expect(heard).toHaveBeenCalledTimes(2);
    vi.doUnmock("@/env");
  });

  it("stops telling whoever left", () => {
    const heard = vi.fn();
    onConnectionChange(heard)();
    onlineManager.setOnline(false);
    expect(heard).not.toHaveBeenCalled();
  });
});
