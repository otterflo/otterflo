import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OnboardingAddressField, slugBlocks, slugBlockText, slugToSend, suggestedSlug } from "../onboarding-address";

describe("a new workspace's address", () => {
  it("comes from the company's own email, else from its name", () => {
    expect(suggestedSlug("alex@acme.example", "Acme Software")).toBe("acme");
    expect(suggestedSlug("alex@gmail.com", "Acme Software")).toBe("acme-software");
    // A second company: whose it is says nothing about its address.
    expect(suggestedSlug("", "Harbor and Hollow")).toBe("harbor-and-hollow");
  });

  it("is sent when the person typed it, and a suggestion only when it is free", () => {
    expect(slugToSend({ slug: "acme", edited: false }, { kind: "available" })).toBe("acme");
    expect(slugToSend({ slug: "acme", edited: false }, { kind: "problem", problem: "taken" })).toBeUndefined();
    expect(slugToSend({ slug: "acme-two", edited: true }, { kind: "unchecked" })).toBe("acme-two");
  });

  it("only stands in the way when the person typed one that can't be used, and says why", () => {
    const typed = (slug: string) => ({ slug, edited: true });
    expect(slugBlocks({ slug: "acme", edited: false }, { kind: "problem", problem: "taken" })).toBe(false);
    expect(slugBlockText({ slug: "acme", edited: false }, { kind: "problem", problem: "taken" })).toBeNull();
    expect(slugBlockText(typed("acme"), { kind: "available" })).toBeNull();
    expect(slugBlockText(typed("acme"), { kind: "problem", problem: "taken" })).toBe("The address “acme” is taken. Try another.");
    expect(slugBlockText(typed("admin"), { kind: "problem", problem: "reserved" })).toBe("The address “admin” is reserved. Try another.");
    expect(slugBlockText(typed("acme co"), { kind: "problem", problem: "invalid" })).toMatch(/lowercase letters, digits and dashes/);
    expect(slugBlockText(typed("a".repeat(49)), { kind: "problem", problem: "invalid" })).toBe("Keep the address to 48 characters.");
    expect(slugBlockText(typed(""), { kind: "empty" })).toBe("Type an address for your workspace.");
  });
});

describe("the address's field", () => {
  afterEach(() => vi.unstubAllGlobals());
  const drawn = (slug: string, edited: boolean, check: Parameters<typeof slugToSend>[1]) => {
    vi.stubGlobal("window", { location: { origin: "https://app.acme.example" } });
    return renderToStaticMarkup(createElement(OnboardingAddressField, { email: "alex@acme.example", value: { slug, edited }, check, onChange: () => undefined }));
  };

  it("says under it whether the address is free: over its end it would stand on a long one", () => {
    const html = drawn("harbor-boats-of-the-northern-coast", true, { kind: "available" });
    expect(html.indexOf("Available")).toBeGreaterThan(html.indexOf("<input"));
    expect(html).not.toMatch(/class="[^"]*\babsolute\b/);
    expect(drawn("harbor", true, { kind: "problem", problem: "taken" })).toContain("Taken");
  });

  it("says once that the suggested one is taken, and what happens then", () => {
    const html = drawn("acme", false, { kind: "problem", problem: "taken" });
    expect(html).toContain("acme is taken. Pick another, or we&#x27;ll make one from the name.");
    expect(html).not.toContain("Taken");
  });
});
