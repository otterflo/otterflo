import { describe, expect, it } from "vitest";
import { normalizeHex, textOn } from "../brand";
import { logoFileProblem, plainCompanyInput, plainNameProblem } from "../company";
import { addressKind, codeDigits, emailDomain, websiteDomain, websiteProblem } from "../email";
import { isPendingSignUp } from "../pending-signup";

describe("work and personal addresses (W54, W63)", () => {
  it("tells a work address from a personal one", () => {
    expect(addressKind("alex@acme.example")).toBe("work");
    expect(addressKind("alex.morgan@gmail.com")).toBe("personal");
    expect(addressKind("ALEX@Outlook.com")).toBe("personal");
    expect(addressKind("alex")).toBe("invalid");
    expect(emailDomain(" alex@Acme.Example ")).toBe("acme.example");
  });

  it("reads the website a personal address points to", () => {
    expect(websiteDomain("acme.example")).toBe("acme.example");
    expect(websiteDomain("https://www.acme.example/pricing?x=1")).toBe("acme.example");
    expect(websiteDomain("http://acme.example:443/")).toBe("acme.example");
    expect(websiteDomain("not a site")).toBeNull();
    expect(websiteDomain("gmail.com")).toBeNull();
    expect(websiteProblem("")).toMatch(/website/);
    expect(websiteProblem("gmail.com")).toMatch(/mail provider/);
    expect(websiteProblem("acme.example")).toBeNull();
  });

  it("keeps the code to six digits", () => {
    expect(codeDigits("48 1-29x7")).toBe("481297");
    expect(codeDigits("12345678")).toBe("123456");
  });

  it("only trusts a well-formed pending sign-up", () => {
    expect(isPendingSignUp({ email: "alex@gmail.com", lookupId: null, plain: true, sentAt: 1 })).toBe(true);
    expect(isPendingSignUp({ email: "alex@gmail.com", plain: true })).toBe(false);
    expect(isPendingSignUp(null)).toBe(false);
  });
});

describe("the plain form (no website, no model)", () => {
  it("needs a name and sends the basics without a lookup", () => {
    expect(plainNameProblem("  ")).toBe("Name your company.");
    expect(plainNameProblem("x".repeat(101))).toMatch(/100/);
    expect(plainCompanyInput({ name: " Acme Software ", accent: "#1f7a4d", businessType: "software", logo: null })).toEqual({
      name: "Acme Software",
      businessType: "software",
      logo: null,
      colors: ["#1F7A4D"],
    });
  });

  it("takes logos the API takes, under 1 MB", () => {
    expect(logoFileProblem({ type: "image/png", size: 2_000 })).toBeNull();
    expect(logoFileProblem({ type: "image/svg+xml", size: 2_000 })).toBeNull();
    expect(logoFileProblem({ type: "image/bmp", size: 2_000 })).toMatch(/PNG/);
    expect(logoFileProblem({ type: "image/png", size: 2 * 1024 * 1024 })).toMatch(/1 MB/);
  });

  it("checks brand colors and picks readable text on them", () => {
    expect(normalizeHex("1f7a4d")).toBe("#1F7A4D");
    expect(normalizeHex("#12")).toBeNull();
    expect(textOn("#1F7A4D")).toBe("#FFFFFF");
    expect(textOn("#FFD24D")).toBe("#0E0F12");
  });
});
