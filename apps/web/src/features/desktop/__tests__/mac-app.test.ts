import { describe, expect, it } from "vitest";
import { MAC_APP_DMG_URL, MAC_APP_NEEDS, macAppOffer, macAppUrl } from "../mac-app";

describe("Get the Mac app", () => {
  it("downloads the latest release's DMG, the website's link too, unless a build names another address", () => {
    expect(MAC_APP_DMG_URL).toBe("https://releases.otterflo.com/desktop/Otterflo.dmg");
    expect(macAppUrl({})).toBe(MAC_APP_DMG_URL);
    expect(macAppUrl({ VITE_MAC_APP_URL: "   " })).toBe(MAC_APP_DMG_URL);
    expect(macAppUrl({ VITE_MAC_APP_URL: " https://downloads.acme.example/Otterflo.dmg " })).toBe("https://downloads.acme.example/Otterflo.dmg");
  });

  it("says plainly that it is for Apple silicon only", () => {
    expect(MAC_APP_NEEDS).toMatch(/Apple silicon/);
    expect(MAC_APP_NEEDS).toMatch(/macOS 13 or later/);
    expect(MAC_APP_NEEDS).toMatch(/Not for Intel Macs/);
  });

  it("is offered in a browser, and never inside the app itself", () => {
    expect(macAppOffer({}, false)).toEqual({ url: MAC_APP_DMG_URL, needs: MAC_APP_NEEDS });
    expect(macAppOffer({ VITE_MAC_APP_URL: "https://downloads.acme.example/Otterflo.dmg" }, true)).toBeNull();
  });
});
