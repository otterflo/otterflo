import { describe, expect, it } from "vitest";
import { codeMetrics, markPlatform, platformOf } from "../platform";

describe("platformOf", () => {
  it("reads the system from userAgentData, then navigator.platform, then the user agent", () => {
    expect(platformOf({ userAgentData: { platform: "macOS" } })).toBe("mac");
    expect(platformOf({ platform: "MacIntel" })).toBe("mac");
    expect(platformOf({ userAgentData: { platform: "Windows" } })).toBe(
      "windows",
    );
    expect(platformOf({ platform: "Win32" })).toBe("windows");
    expect(platformOf({ platform: "Linux x86_64" })).toBe("linux");
    expect(platformOf({ userAgent: "Mozilla/5.0 (X11; Linux x86_64)" })).toBe(
      "linux",
    );
    expect(
      platformOf({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)" }),
    ).toBe("mac");
  });

  it("counts iPhones and iPads as other, and an unknown system too", () => {
    expect(
      platformOf({
        platform: "MacIntel",
        userAgent: "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)",
      }),
    ).toBe("other");
    expect(
      platformOf({
        platform: "iPhone",
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
      }),
    ).toBe("other");
    expect(platformOf({})).toBe("other");
  });
});

describe("codeMetrics", () => {
  it("is VS Code's defaults: 12 on 18 on the Mac, 14 on 19 elsewhere", () => {
    expect(codeMetrics("mac")).toEqual({ size: 12, leading: 18 });
    expect(codeMetrics("windows")).toEqual({ size: 14, leading: 19 });
    expect(codeMetrics("linux")).toEqual({ size: 14, leading: 19 });
    expect(codeMetrics("other")).toEqual({ size: 14, leading: 19 });
  });
});

describe("markPlatform", () => {
  it("marks the root element with its system", () => {
    const root = {
      dataset: {} as Record<string, string>,
    } as unknown as HTMLElement;
    markPlatform(root);
    expect(root.dataset.platform).toMatch(/^(mac|windows|linux|other)$/);
  });
});
