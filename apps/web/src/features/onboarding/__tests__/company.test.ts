import { describe, expect, it } from "vitest";
import { ACCENT_CHOICES } from "../brand";
import { blankCompanyInput, changesOver, companyChange, findingsFromCompany, findingsFromLookup, logoFromFile, logoPicture } from "../company";
import { emptyFindingsDraft, removeFinding, setValue, type FindingsDraft } from "../findings";
import { fixtureLookup, fixtureState } from "../fixtures";
import type { FindingValue } from "../types";

const company = { ...fixtureState().company, slug: "acme" };
const there = findingsFromCompany(company);
const typed = (...values: FindingValue[]): FindingsDraft => values.reduce((draft, value) => setValue(draft, there, value), emptyFindingsDraft);
const logo = { kind: "logo" as const, choice: { data: "aGk=", mediaType: "image/png" }, previewUrl: null };

describe("coming back to a company that is confirmed", () => {
  it("shows it as it is", () => {
    expect(there.map(({ kind }) => kind)).toEqual(["name", "logo", "colors", "description"]);
    expect(there[1]!.value).toMatchObject({ choice: { url: company.logo!.url } });
    expect(findingsFromCompany({ ...company, logo: null, colors: [], description: null }).map(({ kind }) => kind)).toEqual(["name"]);
  });

  it("sends nothing when nothing changed", () => {
    expect(companyChange(company, emptyFindingsDraft)).toBeNull();
    expect(companyChange(company, emptyFindingsDraft, "acme")).toBeNull();
    // Typed and typed back, or only a space at the end.
    expect(companyChange(company, typed({ kind: "description", value: `${company.description} ` }))).toBeNull();
    expect(companyChange({ ...company, colors: ["#1f7a4d"] }, emptyFindingsDraft)).toBeNull();
  });

  it("sends only what changed", () => {
    expect(companyChange(company, typed({ kind: "name", name: "Acme Health", shortName: "Acme" }))).toEqual({ name: "Acme Health" });
    expect(companyChange(company, typed({ kind: "description", value: "Booking" }), "acme-health")).toEqual({ description: "Booking", slug: "acme-health" });
    expect(companyChange(company, typed(logo))).toEqual({ logo: { data: "aGk=", mediaType: "image/png" } });
    expect(companyChange(company, typed({ kind: "colors", colors: ["#1F7A4D", "#A7D7B8", "#0F2E22"], accent: "#A7D7B8" }))).toEqual({ colors: ["#A7D7B8", "#1F7A4D", "#0F2E22"] });
  });

  it("takes away what was taken away, but never the name", () => {
    let draft = removeFinding(emptyFindingsDraft, "logo");
    draft = removeFinding(draft, "description");
    draft = removeFinding(draft, "colors");
    expect(companyChange(company, draft)).toEqual({ logo: null, description: null, colors: [] });
    expect(companyChange(company, typed({ kind: "name", name: "  ", shortName: "" }))).toBeNull();
  });
});

describe("a company without a website", () => {
  it("is what was typed, with the first color and as any kind of company", () => {
    const draft = setValue(emptyFindingsDraft, [], { kind: "name", name: " Acme ", shortName: "" });
    expect(blankCompanyInput(draft)).toEqual({ name: "Acme", businessType: "other", logo: null, colors: [ACCENT_CHOICES[0]] });
  });

  it("takes the line, the short name, the colors and the logo along", () => {
    let draft = setValue(emptyFindingsDraft, [], { kind: "name", name: "Acme Health", shortName: "Acme" });
    draft = setValue(draft, [], { kind: "description", value: "Booking for clinics" });
    draft = setValue(draft, [], { kind: "colors", colors: ["#111111", "#222222"], accent: "#222222" });
    draft = setValue(draft, [], logo);
    expect(blankCompanyInput(draft)).toEqual({
      name: "Acme Health",
      shortName: "Acme",
      description: "Booking for clinics",
      colors: ["#222222", "#111111"],
      logo: { data: "aGk=", mediaType: "image/png" },
      businessType: "other",
    });
  });
});

describe("a company that turns out to be there already", () => {
  it("gets what was typed as changes, and nothing it has from the lookup", () => {
    const kept = findingsFromLookup(fixtureLookup(8).findings).map((finding) => (finding.kind === "description" ? { ...finding, value: { kind: "description" as const, value: "Typed" } } : finding));
    // The short name, the logo and the colors are the same company's: only the line is new.
    expect(companyChange(company, changesOver(company, kept))).toEqual({ description: "Typed" });
    expect(companyChange(company, changesOver(company, [...kept.filter(({ kind }) => kind !== "logo"), { kind: "logo", value: logo, source: null }]))).toMatchObject({ logo: { data: "aGk=" } });
  });
});

describe("a logo from a file", () => {
  it("goes as base64, and shows from there", async () => {
    const value = await logoFromFile(new File(["hi"], "logo.png", { type: "image/png" }));
    expect(value).toEqual(logo);
    expect(logoPicture(value)).toBe("data:image/png;base64,aGk=");
    expect(logoPicture({ kind: "logo", choice: { from: "lookup" }, previewUrl: "/logo" })).toBe("/logo");
  });
});
