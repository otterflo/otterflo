import { describe, expect, it } from "vitest";
import { fixtureLookup } from "../fixtures";
import { companyScreen } from "../steps";

describe("a new company's first step", () => {
  const none = { plain: false };

  it("asks for the website when there is no lookup, or the address is personal", () => {
    expect(companyScreen(null, none)).toBe("website");
    expect(companyScreen({ ...fixtureLookup(0), status: "needs_website", personal: true }, none)).toBe("website");
  });

  it("waits while the lookup reads or its findings are held, then shows them", () => {
    expect(companyScreen(fixtureLookup(5), none)).toBe("reading");
    expect(companyScreen(fixtureLookup(8, { held: true }), none)).toBe("reading");
    expect(companyScreen(fixtureLookup(8), none)).toBe("findings");
  });

  it("doesn't wait for findings an unconfirmed address will never see", () => {
    expect(companyScreen(fixtureLookup(8, { held: true }), { plain: false, verified: false })).toBe("plain");
    expect(companyScreen(fixtureLookup(5), { plain: false, verified: false })).toBe("reading");
  });

  it("falls back to filling it in when the site couldn't be read, or the person chose it", () => {
    const failed = { ...fixtureLookup(2), status: "failed" as const, error: { code: "timeout", message: "The site took too long." } };
    expect(companyScreen(failed, none)).toBe("plain");
    expect(companyScreen(fixtureLookup(8), { plain: true })).toBe("plain");
  });
});
