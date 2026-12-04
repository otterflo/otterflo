import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetApiImages, loadApiImage, loadedApiImage, needsToken } from "../api-image";

const API = "http://api.otterflo.localhost:4300";
const PAGE = "http://app.otterflo.localhost:4300/w/acme";
const LOGO = `${API}/v1/workspaces/w-1/avatar?v=1`;

afterEach(() => forgetApiImages());

describe("API images in the desktop app", () => {
  it("fetches only the API's images, and only in the desktop app (a browser's <img> sends the cookie)", () => {
    expect(needsToken(LOGO, true, API, PAGE)).toBe(true);
    expect(needsToken(LOGO, false, API, PAGE)).toBe(false);
    expect(needsToken("https://cdn.example/logo.png", true, API, PAGE)).toBe(false);
    expect(needsToken("blob:http://app.otterflo.localhost:4300/1", true, API, PAGE)).toBe(false);
  });

  it("loads a logo once through the app's fetch, which carries the account's token, and shares it", async () => {
    const fetchImpl = vi.fn(async () => new Response(new Blob(["png"], { type: "image/png" })));
    const toObjectUrl = vi.fn(() => "blob:logo-1");
    const [first, second] = await Promise.all([loadApiImage(LOGO, fetchImpl, toObjectUrl), loadApiImage(LOGO, fetchImpl, toObjectUrl)]);
    expect(first).toBe("blob:logo-1");
    expect(second).toBe("blob:logo-1");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith(LOGO);
    expect(loadedApiImage(LOGO)).toBe("blob:logo-1");
    // Kept: the next square shows it at once.
    expect(await loadApiImage(LOGO, fetchImpl, toObjectUrl)).toBe("blob:logo-1");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("answers null when the API refuses, and asks again next time", async () => {
    const refused = vi.fn(async () => new Response("{}", { status: 401 }));
    expect(await loadApiImage(LOGO, refused, () => "blob:never")).toBeNull();
    expect(loadedApiImage(LOGO)).toBeNull();
    const offline = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await loadApiImage(LOGO, offline, () => "blob:never")).toBeNull();
    const ok = vi.fn(async () => new Response(new Blob(["png"])));
    expect(await loadApiImage(LOGO, ok, () => "blob:logo-2")).toBe("blob:logo-2");
    expect(refused).toHaveBeenCalledTimes(1);
    expect(ok).toHaveBeenCalledTimes(1);
  });
});
