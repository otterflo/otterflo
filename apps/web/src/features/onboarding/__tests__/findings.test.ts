import { describe, expect, it } from "vitest";
import { ACCENT_CHOICES } from "../brand";
import { accentFirst, companyInput, findingsFromLookup } from "../company";
import {
  editFinding,
  emptyFindingsDraft,
  forAnotherSite,
  isRemoved,
  keptFindings,
  removeFinding,
  setValue,
  shownValue,
  undoLastRemove,
  undoRemove,
  valueOf,
  type FindingsDraft,
} from "../findings";
import { fixtureLookup } from "../fixtures";

const lookup = fixtureLookup(8);
const findings = findingsFromLookup(lookup.findings);
const find = (kind: string) => findings.find((finding) => finding.kind === kind)!;

describe("the lookup's findings as cards", () => {
  it("makes one card per finding, in the boards' order, with the accent from the site", () => {
    expect(findings.map((finding) => finding.kind)).toEqual(["name", "logo", "colors", "business_type", "description", "enrichment"]);
    expect(find("colors").value).toEqual({ kind: "colors", colors: ["#1F7A4D", "#A7D7B8", "#0F2E22"], accent: "#1F7A4D" });
    expect(find("enrichment").value).toEqual({ kind: "enrichment", text: "51–200 people · Portland, OR" });
  });

  it("has no Size and place card without enrichment, and no cards while findings are held", () => {
    expect(findingsFromLookup(fixtureLookup(8, { enrichment: false }).findings).map((finding) => finding.kind)).not.toContain("enrichment");
    expect(findingsFromLookup(fixtureLookup(8, { held: true }).findings)).toEqual([]);
  });
});

describe("editing, removing and undoing", () => {
  it("shows an edit over the found value", () => {
    const name = find("name");
    const draft = editFinding(emptyFindingsDraft, name, { kind: "name", name: "Acme", shortName: "Acme" });
    expect(shownValue(draft, name)).toEqual({ kind: "name", name: "Acme", shortName: "Acme" });
  });

  it("says where something was found only while it is what was found", () => {
    const description = find("description");
    const source = (draft: FindingsDraft) => keptFindings(findings, draft).find(({ kind }) => kind === "description")!.source;
    const edited = editFinding(emptyFindingsDraft, description, { kind: "description", value: "Booking for clinics" });
    expect(source(emptyFindingsDraft)).toEqual(description.source);
    expect(source(edited)).toBeNull();
    expect(source(editFinding(edited, description, description.value))).toEqual(description.source);
  });

  it("forgets an edit that comes back to the found value", () => {
    const name = find("name");
    const edited = editFinding(emptyFindingsDraft, name, { kind: "name", name: "Other", shortName: "Other" });
    expect(editFinding(edited, name, name.value).edits).toEqual({});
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
});

describe("what somebody types where nothing was found", () => {
  const nameOnly = findings.filter((finding) => finding.kind === "name");
  const line = { kind: "description" as const, value: "Booking for clinics" };

  it("counts beside what was found, without a source", () => {
    const kept = keptFindings(nameOnly, setValue(emptyFindingsDraft, nameOnly, line));
    expect(kept.map((finding) => finding.kind)).toEqual(["name", "description"]);
    expect(valueOf(kept, "description")).toEqual(line);
    expect(kept[1]!.source).toBeNull();
    expect(valueOf(kept, "logo")).toBeNull();
  });

  it("goes away and comes back like something found", () => {
    const typed = setValue(emptyFindingsDraft, nameOnly, line);
    const gone = removeFinding(typed, "description");
    expect(valueOf(keptFindings(nameOnly, gone), "description")).toBeNull();
    expect(valueOf(keptFindings(nameOnly, undoRemove(gone, "description")), "description")).toEqual(line);
    // Typing again is as good as Undo.
    expect(setValue(gone, nameOnly, line).removed).toEqual([]);
  });

  it("wins over what a website says later", () => {
    const draft = setValue(emptyFindingsDraft, [], line);
    expect(valueOf(keptFindings(findings, draft), "description")).toEqual(line);
    expect(valueOf(keptFindings(findings, draft), "name")).toEqual(find("name").value);
  });
});

describe("reading another website", () => {
  const nameOnly = findings.filter((finding) => finding.kind === "name");
  const other = { kind: "name" as const, name: "Northwind Labs", shortName: "Northwind" };
  const line = { kind: "description" as const, value: "Typed by hand" };

  it("keeps what was typed by hand, and drops the changes of what the last one said", () => {
    let draft = setValue(emptyFindingsDraft, nameOnly, other);
    draft = setValue(draft, nameOnly, line);
    draft = removeFinding(draft, "enrichment");
    const next = forAnotherSite(draft, nameOnly);
    const kept = keptFindings(findings, next);
    expect(valueOf(kept, "name")).toEqual(find("name").value);
    expect(valueOf(kept, "description")).toEqual(line);
    expect(kept.map((finding) => finding.kind)).toContain("enrichment");
  });

  it("still shows those changes where the new one says nothing, also after a second one", () => {
    const next = forAnotherSite(setValue(emptyFindingsDraft, nameOnly, other), nameOnly);
    expect(valueOf(keptFindings([], next), "name")).toEqual(other);
    expect(valueOf(keptFindings([], forAnotherSite(next, [])), "name")).toEqual(other);
  });
});

describe("what Confirm sends", () => {
  it("sends the lookup, the person's values, the accent first and every tool", () => {
    const draft = editFinding(emptyFindingsDraft, find("colors"), { kind: "colors", colors: ["#1F7A4D", "#A7D7B8", "#0F2E22"], accent: "#A7D7B8" });
    expect(companyInput(lookup, findings, draft)).toEqual({
      lookupId: "lookup-1",
      name: "Acme Software",
      shortName: "Acme",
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

  it("takes the first color to choose from where the site has none, and none where the person took it away", () => {
    const without = findings.filter(({ kind }) => kind !== "colors");
    expect(companyInput(lookup, without, emptyFindingsDraft).colors).toEqual([ACCENT_CHOICES[0]]);
    expect(companyInput(lookup, findings, removeFinding(emptyFindingsDraft, "colors")).colors).toEqual([]);
  });

  it("names the workspace after the domain when the name was removed", () => {
    const input = companyInput(lookup, findings, removeFinding(emptyFindingsDraft, "name"));
    expect(input.name).toBe("acme.example");
    expect(input.shortName).toBe("acme.example");
  });

  it("keeps at most six colors, the accent first, without repeats", () => {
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
