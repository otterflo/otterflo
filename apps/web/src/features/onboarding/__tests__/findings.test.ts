import { describe, expect, it } from "vitest";
import { accentFirst, companyInput, findingsFromLookup } from "../company";
import {
  confirmLabel,
  editFinding,
  emptyFindingsDraft,
  isEdited,
  isRemoved,
  keptFindings,
  removeFinding,
  revertEdit,
  shownValue,
  undoLastRemove,
  undoRemove,
} from "../findings";
import { fixtureLookup } from "../fixtures";

const lookup = fixtureLookup(8);
const findings = findingsFromLookup(lookup.findings);
const find = (kind: string) => findings.find((finding) => finding.kind === kind)!;

describe("the lookup's findings as cards", () => {
  it("makes one card per finding, in the boards' order, with the accent from the site", () => {
    expect(findings.map((finding) => finding.kind)).toEqual(["name", "logo", "colours", "business_type", "description", "enrichment"]);
    expect(find("colours").value).toEqual({ kind: "colours", colours: ["#1F7A4D", "#A7D7B8", "#0F2E22"], accent: "#1F7A4D" });
    expect(find("enrichment").value).toEqual({ kind: "enrichment", text: "51–200 people · Portland, OR" });
  });

  it("has no Size and place card without enrichment, and no cards while findings are held", () => {
    expect(findingsFromLookup(fixtureLookup(8, { enrichment: false }).findings).map((finding) => finding.kind)).not.toContain("enrichment");
    expect(findingsFromLookup(fixtureLookup(8, { held: true }).findings)).toEqual([]);
  });
});

describe("editing, removing and undoing", () => {
  it("shows an edit over the found value, and Undo goes back to what was found", () => {
    const name = find("name");
    let draft = editFinding(emptyFindingsDraft, name, { kind: "name", name: "Fernway", shortName: "Fern" });
    expect(isEdited(draft, "name")).toBe(true);
    expect(shownValue(draft, name)).toEqual({ kind: "name", name: "Fernway", shortName: "Fern" });
    draft = revertEdit(draft, "name");
    expect(isEdited(draft, "name")).toBe(false);
    expect(shownValue(draft, name)).toEqual(name.value);
  });

  it("forgets an edit that comes back to the found value", () => {
    const name = find("name");
    const edited = editFinding(emptyFindingsDraft, name, { kind: "name", name: "Other", shortName: "Other" });
    expect(isEdited(editFinding(edited, name, name.value), "name")).toBe(false);
  });

  it("refuses a value of another kind", () => {
    expect(() => editFinding(emptyFindingsDraft, find("name"), { kind: "description", value: "x" })).toThrow();
  });

  it("removes a finding, keeps its edit for Undo, and brings it back", () => {
    const description = find("description");
    let draft = editFinding(emptyFindingsDraft, description, { kind: "description", value: "Booking for clinics" });
    draft = removeFinding(draft, "description");
    expect(isRemoved(draft, "description")).toBe(true);
    expect(keptFindings(findings, draft).map((finding) => finding.kind)).not.toContain("description");
    draft = undoRemove(draft, "description");
    expect(isRemoved(draft, "description")).toBe(false);
    expect(shownValue(draft, description)).toEqual({ kind: "description", value: "Booking for clinics" });
  });

  it("brings back the finding removed last with ⌘Z", () => {
    let draft = removeFinding(removeFinding(emptyFindingsDraft, "logo"), "enrichment");
    draft = undoLastRemove(draft);
    expect(draft.removed).toEqual(["logo"]);
    expect(undoLastRemove(emptyFindingsDraft)).toBe(emptyFindingsDraft);
  });

  it("counts what will be confirmed", () => {
    expect(confirmLabel(findings, emptyFindingsDraft)).toBe("Confirm 6 findings");
    expect(confirmLabel(findings, removeFinding(emptyFindingsDraft, "enrichment"))).toBe("Confirm 5 findings");
    const all = findings.reduce((draft, finding) => removeFinding(draft, finding.kind), emptyFindingsDraft);
    expect(confirmLabel(findings, all)).toBe("Continue");
  });
});

describe("what Confirm sends", () => {
  it("sends the lookup, the person's values, the accent first and every tool", () => {
    const draft = editFinding(emptyFindingsDraft, find("colours"), { kind: "colours", colours: ["#1F7A4D", "#A7D7B8", "#0F2E22"], accent: "#A7D7B8" });
    expect(companyInput(lookup, findings, draft)).toEqual({
      lookupId: "lookup-1",
      name: "Fernway Software",
      shortName: "Fernway",
      description: "Online booking and reminders for outpatient clinics.",
      colors: ["#A7D7B8", "#1F7A4D", "#0F2E22"],
      logo: { from: "lookup" },
      tools: ["intercom", "hubspot", "stripe"],
      enrichment: true,
      businessType: "software",
    });
  });

  it("sends removals as the contract asks: no description, no logo, no Size and place", () => {
    let draft = removeFinding(emptyFindingsDraft, "description");
    draft = removeFinding(draft, "logo");
    draft = removeFinding(draft, "enrichment");
    const input = companyInput(lookup, findings, draft);
    expect(input.description).toBeNull();
    expect(input.logo).toBeNull();
    expect(input.enrichment).toBe(false);
  });

  it("names the workspace after the domain when the name was removed", () => {
    const input = companyInput(lookup, findings, removeFinding(emptyFindingsDraft, "name"));
    expect(input.name).toBe("fernway.example");
    expect(input.shortName).toBe("fernway.example");
  });

  it("keeps at most six colours, the accent first, without repeats", () => {
    expect(accentFirst(["#111111", "#222222", "#333333", "#444444", "#555555", "#666666", "#777777"], "#333333")).toEqual([
      "#333333",
      "#111111",
      "#222222",
      "#444444",
      "#555555",
      "#666666",
    ]);
  });
});
