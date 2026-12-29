import { describe, expect, it } from "vitest";
import { findingsFromLookup } from "../company";
import { EMPTY_COMPANY, type CompanyDraft } from "../draft";
import { emptyFindingsDraft, setValue } from "../findings";
import { fixtureFindings, fixtureLookup } from "../fixtures";
import { beginsByItself, fieldIssue, pageName, readingLine, readingMissed, readingStarted, readsFirst, runningCheck, sourceLine } from "../lookup";

const draft = (over: Partial<CompanyDraft> = {}): CompanyDraft => ({ ...EMPTY_COMPANY, ...over });
const typedName = setValue(emptyFindingsDraft, [], { kind: "name", name: "Harbor Boats", shortName: "" });
const own = { website: "acme.example", byThem: false };
const boats = { website: "boats.example", byThem: true };

describe("when a website is read", () => {
  it("begins with the person's own domain until they say something about a website", () => {
    expect(beginsByItself(draft(), "acme.example")).toBe(true);
    expect(beginsByItself(draft({ website: "boats.example" }), "acme.example")).toBe(false);
    expect(beginsByItself(draft({ blank: true }), "acme.example")).toBe(false);
    expect(beginsByItself(draft({ mine: true }), "acme.example")).toBe(false);
  });

  it("asks for nothing by itself with a personal address, which says nothing about a company", () => {
    expect(beginsByItself(draft(), null)).toBe(false);
  });

  it("begins again after a reload when the first try didn't get through", () => {
    const missed = { ...draft(), ...readingMissed(draft(), own) };
    // The domain is in the field, to be read with Continue too.
    expect(missed).toEqual(draft({ website: "acme.example" }));
    expect(beginsByItself(missed, "acme.example")).toBe(true);
  });

  it("opens the rest to fill in when it can't start for an address they typed, and keeps the address", () => {
    expect(readingMissed(draft({ website: "https://www.boats.example/about" }), boats)).toEqual({ website: "https://www.boats.example/about", blank: true });
    // "Try again" under one that couldn't be read: it was in the field without being typed.
    expect(readingMissed(draft(), boats)).toEqual({ website: "boats.example", blank: true });
    // They said meanwhile that there is none.
    expect(readingMissed(draft({ blank: true }), own).website).toBeNull();
  });

  it("goes on with what was filled in by hand while the address can't be read, and never with another website's findings", () => {
    expect(readsFirst({ unread: true, missed: false, byHand: true })).toBe(true);
    expect(readsFirst({ unread: true, missed: true, byHand: true })).toBe(false);
    expect(readsFirst({ unread: true, missed: true, byHand: false })).toBe(true);
    expect(readsFirst({ unread: false, missed: false, byHand: false })).toBe(false);
  });

  it("keeps what somebody typed in the field while the first one was on its way", () => {
    const started = (website: string | null, asked: { website: string; byThem: boolean }) => readingStarted(draft(), draft({ website }), asked, "l1", []).website;
    expect(started(null, own)).toBeNull();
    expect(started("https://acme.example/", own)).toBeNull();
    expect(started("boats.ex", own)).toBe("boats.ex");
    expect(started("boats.example.org", boats)).toBe("boats.example.org");
  });

  it("only fills in what they left empty, or everything when they typed nothing", () => {
    const blank = draft({ blank: true, website: "boats.example" });
    expect(readingStarted(blank, blank, boats, "l1", [])).toMatchObject({ lookupId: "l1", website: null, blank: false, mine: false });
    const byHand = { ...blank, own: typedName };
    expect(readingStarted(byHand, byHand, boats, "l1", [])).toMatchObject({ blank: false, mine: true });
  });

  it("stays without a website when they said so while it was on its way", () => {
    const before = draft({ website: "boats.example" });
    expect(readingStarted(before, draft({ blank: true }), boats, "l1", [])).toEqual({ lookupId: "l1", website: null });
    expect(readingStarted(draft(), draft({ blank: true }), own, "l1", [])).toEqual({ lookupId: "l1", website: null });
  });

  it("leaves nothing wrong with the field of somebody who has no website", () => {
    const issue = "Too many lookups. Try again later, or fill in your company yourself.";
    expect(fieldIssue(issue, draft())).toBe(issue);
    expect(fieldIssue(issue, draft({ blank: true }))).toBeNull();
    // They typed one after all.
    expect(fieldIssue(issue, draft({ blank: true, website: "boats.example" }))).toBe(issue);
  });

  it("drops the changes of what the last website said", () => {
    const found = findingsFromLookup(fixtureLookup(8).findings);
    const before = draft({ website: "boats.example", found: setValue(emptyFindingsDraft, found, { kind: "name", name: "Acme Two", shortName: "" }) });
    expect(readingStarted(before, before, boats, "l2", found).found).toMatchObject({ edits: {}, earlier: { name: { name: "Acme Two" } } });
  });
});

describe("what the website is being read for", () => {
  it("goes by the first check that is still pending", () => {
    expect(runningCheck(fixtureLookup(5))).toBe("description");
    expect(runningCheck(fixtureLookup(8))).toBeNull();
    expect(readingLine(fixtureLookup(0))).toBe("Reading the homepage");
    expect(readingLine(fixtureLookup(2))).toBe("Looking for the logo");
    expect(readingLine(fixtureLookup(7))).toBe("Looking up its size and place");
  });

  it("says something true before the first check, and after the last", () => {
    expect(readingLine(null)).toBe("Reading the homepage");
    const { checks } = fixtureLookup(8);
    expect(readingLine({ status: "running", checks })).toBe("Almost done");
  });
});

describe("where something was found", () => {
  it("names a page as people write it", () => {
    expect(pageName("https://acme.example/about/")).toBe("acme.example/about");
    expect(pageName("https://www.acme.example/")).toBe("acme.example");
    expect(pageName("not an address")).toBe("not an address");
  });

  it("names the page, the logo or the directory, and nothing for what was typed", () => {
    expect(sourceLine(fixtureFindings.description!.source)).toBe("From acme.example/about");
    expect(sourceLine(fixtureFindings.colors[1]!.source)).toBe("From the logo");
    expect(sourceLine(fixtureFindings.enrichment!.source)).toBe("From a company directory");
    expect(sourceLine({ kind: "domain" })).toBe("From the web address");
    expect(sourceLine(null)).toBeNull();
  });
});
