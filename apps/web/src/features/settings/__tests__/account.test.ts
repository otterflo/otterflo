import { describe, expect, it } from "vitest";
import { AuthError, authCall, describeDevice, devicesSummary } from "../account";

const SAFARI_IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1";
const CHROME_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
const EDGE_WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0";
const FIREFOX_LINUX = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";
const OTTERFLO_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Tauri/2.0 Otterflo/0.1";

describe("devices", () => {
  it("names a device from its user agent, as the board does", () => {
    expect(describeDevice(SAFARI_IPHONE)).toBe("Safari on iPhone");
    expect(describeDevice(CHROME_MAC)).toBe("Chrome on Mac");
    expect(describeDevice(EDGE_WINDOWS)).toBe("Edge on Windows");
    expect(describeDevice(FIREFOX_LINUX)).toBe("Firefox on Linux");
    expect(describeDevice(OTTERFLO_MAC)).toBe("the Otterflo app on a Mac");
    expect(describeDevice("curl/8.7.1")).toBeNull();
    expect(describeDevice(null)).toBeNull();
  });

  it("puts this browser first and names the others once each", () => {
    const summary = devicesSummary(
      [
        { id: "a", userAgent: SAFARI_IPHONE },
        { id: "me", userAgent: CHROME_MAC },
        { id: "b", userAgent: OTTERFLO_MAC },
        { id: "c", userAgent: SAFARI_IPHONE },
      ],
      "me",
    );
    expect(summary).toEqual({
      title: "Signed in on 4 devices",
      detail: "This browser, Safari on iPhone and the Otterflo app on a Mac",
      others: 3,
    });
  });

  it("says one device when it's only this browser", () => {
    expect(devicesSummary([{ id: "me", userAgent: CHROME_MAC }], "me")).toEqual({
      title: "Signed in on 1 device",
      detail: "This browser",
      others: 0,
    });
    expect(devicesSummary([{ id: "me" }, { id: "x", userAgent: "curl/8" }], "me").detail).toBe("This browser and another device");
  });
});

describe("Better Auth calls", () => {
  it("throw the refusal with its sentence and code", async () => {
    await expect(authCall(Promise.resolve({ data: { ok: true }, error: null }))).resolves.toEqual({ ok: true });
    const refused = authCall(
      Promise.resolve({ data: null, error: { code: "FAILED_TO_UNLINK_LAST_ACCOUNT", message: "You can't unlink your last account", status: 400 } }),
    );
    await expect(refused).rejects.toBeInstanceOf(AuthError);
    await expect(refused).rejects.toMatchObject({ code: "FAILED_TO_UNLINK_LAST_ACCOUNT", message: "You can't unlink your last account" });
  });
});
