import { createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SAVE_DELAY_MS, uiSettingsKeys } from "@/features/side-panel/ui-settings";
import { api } from "@/lib/api";
import { useChatWidth } from "../chat-width";
import { memoryStorage } from "./app-at";
import { blankPage, type BlankPage } from "./blank-page";

/** How wide the chat beside a page is: where the server keeps it, and where only this device does. */

let page: BlankPage;
let workspaces = 0;

beforeEach(() => {
  vi.useFakeTimers();
  page = blankPage();
  vi.stubGlobal("localStorage", memoryStorage());
});
afterEach(() => {
  page.leave();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The width on screen in a workspace of its own, whose settings the server answers with `layout`. */
async function widthWith(layout: Record<string, unknown>, workspaceId = `ws-width-${++workspaces}`) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(uiSettingsKeys.settings(workspaceId), { layout });
  const now: { width: number; change: (width: number | null) => void } = { width: 0, change: () => undefined };
  const Column = () => {
    [now.width, now.change] = useChatWidth(workspaceId);
    return null;
  };
  await page.draw(createElement(QueryClientProvider, { client }, createElement(Column)));
  return { now, workspaceId, client, change: (width: number | null) => page.after(() => now.change(width)), wait: () => page.after(() => vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)) };
}

describe("the chat's width", () => {
  it("is 400 until somebody drags it, and follows them where the server keeps it", async () => {
    const send = vi.spyOn(api, "request").mockImplementation(async (_method, _path, body) => body as never);
    const { now, change, wait } = await widthWith({ chatSide: "center", chatWidth: null });
    expect(now.width).toBe(400);
    await change(523.6);
    expect(now.width).toBe(524);
    expect(send).not.toHaveBeenCalled();
    await wait();
    expect(send).toHaveBeenCalledExactlyOnceWith("PATCH", expect.stringContaining("/ui-settings"), { layout: { chatWidth: 524 } });
    await change(null);
    await wait();
    expect(now.width).toBe(400);
    expect(send).toHaveBeenLastCalledWith("PATCH", expect.any(String), { layout: { chatWidth: null } });
  });

  it("stays between 320 and 720", async () => {
    vi.spyOn(api, "request").mockImplementation(async (_method, _path, body) => body as never);
    const { now, change } = await widthWith({ chatWidth: 480 });
    expect(now.width).toBe(480);
    await change(100);
    expect(now.width).toBe(320);
    await change(2000);
    expect(now.width).toBe(720);
  });

  it("is kept on this device by a server that doesn't know it, and never sent there", async () => {
    const send = vi.spyOn(api, "request").mockImplementation(async (_method, _path, body) => body as never);
    const { now, change, wait, workspaceId } = await widthWith({ chatSide: "center", filePanelWidth: null });
    await change(560);
    await wait();
    expect(now.width).toBe(560);
    expect(send).not.toHaveBeenCalled();
    expect([...Array(localStorage.length)].map((_, index) => localStorage.getItem(localStorage.key(index)!))).toContain("560");
    // The next start, before anything has loaded.
    expect((await widthWith({ chatSide: "center" }, workspaceId)).now.width).toBe(560);
  });

  it("goes back when the server doesn't take it", async () => {
    vi.spyOn(api, "request").mockRejectedValue(new Error("Offline"));
    const { now, change, wait } = await widthWith({ chatWidth: 480 });
    await change(600);
    expect(now.width).toBe(600);
    await wait();
    expect(now.width).toBe(480);
  });
});
