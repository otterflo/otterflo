import { describe, expect, it } from "vitest";
import { answererLine, answererName, callsCount, capLabel, centsLabel, foldersLine, lookupsCount, moneyLabel, offLine, priceLines, priceWords, resetDay, unitLabel, usableLine, usageLine } from "../format";
import { DANA, HOOTSUITE, HUBSPOT } from "./fixtures";

describe("Lookup prices", () => {
  it("writes under a cent with at most two significant digits", () => {
    expect(centsLabel(1_000)).toBe("0.1¢");
    expect(centsLabel(2_000)).toBe("0.2¢");
    expect(centsLabel(120)).toBe("0.012¢");
    expect(centsLabel(390)).toBe("0.039¢");
    expect(centsLabel(5)).toBe("0.0005¢");
    expect(centsLabel(0)).toBe("0¢");
  });

  it("writes cents under a dollar and dollars above", () => {
    expect(centsLabel(10_000)).toBe("1¢");
    expect(centsLabel(20_000)).toBe("2¢");
    expect(centsLabel(15_000)).toBe("1.5¢");
    expect(centsLabel(1_200_000)).toBe("$1.20");
  });

  it("rounds the most a call can cost up, never down", () => {
    expect(centsLabel(13_500, true)).toBe("1.4¢");
    expect(centsLabel(10_010, true)).toBe("1.1¢");
    expect(centsLabel(3_250, true)).toBe("0.33¢");
    expect(centsLabel(9_990, true)).toBe("1¢");
    expect(centsLabel(25_000, true)).toBe("2.5¢");
    expect(centsLabel(1_000, true)).toBe("0.1¢");
    expect(centsLabel(246_000, true)).toBe("24.6¢");
    expect(centsLabel(0, true)).toBe("0¢");
  });

  it("says one price on one line, with its unit when it isn't per call", () => {
    expect(priceLines({ unit: "call", micros: 20_000, fromMicros: 20_000, missesCharged: false })).toEqual({ price: "2¢", most: null });
    expect(priceLines({ unit: "results", micros: 2_000, fromMicros: 2_000, per: 10, missesCharged: false })).toEqual({ price: "0.2¢ per 10", most: null });
    expect(priceLines({ unit: "match", micros: 40_000, fromMicros: 40_000, missesCharged: false })).toEqual({ price: "4¢ per match", most: null });
    expect(priceLines(null)).toEqual({ price: "—", most: null });
  });

  it("says a range on two lines, and usually only when the service does", () => {
    expect(priceLines({ unit: "call", micros: 25_000, fromMicros: 850, usualMicros: 850, missesCharged: false })).toEqual({ price: "usually 0.085¢", most: "up to 2.5¢" });
    expect(priceLines({ unit: "results", micros: 10_000, fromMicros: 2_000, usualMicros: 2_000, per: 10, missesCharged: false })).toEqual({ price: "usually 0.2¢", most: "up to 1¢ per 10" });
    expect(priceLines({ unit: "call", micros: 200_000, fromMicros: 20_000, missesCharged: false })).toEqual({ price: "from 2¢", most: "up to 20¢" });
    // The most is the dearest variant's.
    expect(
      priceLines({ unit: "call", micros: 20_000, fromMicros: 20_000, missesCharged: false, variants: [{ when: { depth: "deep" }, unit: "call", micros: 200_000, fromMicros: 200_000 }] }),
    ).toEqual({ price: "from 2¢", most: "up to 20¢" });
    // A variant priced by the page has no "up to" a call.
    expect(
      priceLines({ unit: "call", micros: 2_000, fromMicros: 2_000, missesCharged: false, variants: [{ when: { mode: "pages" }, unit: "page", micros: 2_000, fromMicros: 2_000 }] }),
    ).toEqual({ price: "from 0.2¢", most: null });
  });

  it("leaves free variants out: starting an audit costs, reading it doesn't", () => {
    expect(
      priceLines({
        unit: "page",
        micros: 150,
        fromMicros: 150,
        unitsFrom: "maxPages",
        missesCharged: false,
        variants: [
          { when: { action: "issues" }, unit: "call", micros: 0, fromMicros: 0 },
          { when: { javascript: true }, unit: "page", micros: 1_500, fromMicros: 1_500, unitsFrom: "maxPages" },
        ],
      }),
    ).toEqual({ price: "from 0.015¢", most: "up to 0.15¢ per page" });
  });

  it("writes a whole price on one line, with what it is for", () => {
    expect(priceWords({ unit: "call", micros: 1_000, fromMicros: 1_000, missesCharged: false })).toBe("0.1¢ a call");
    expect(priceWords({ unit: "call", micros: 25_000, fromMicros: 850, usualMicros: 850, missesCharged: false })).toBe("usually 0.085¢, up to 2.5¢ a call");
    expect(priceWords({ unit: "results", micros: 20_000, fromMicros: 20_000, per: 10, missesCharged: false })).toBe("2¢ per 10");
    // The least of two that are priced by different things is a price of neither.
    expect(
      priceWords({ unit: "call", micros: 2_000, fromMicros: 2_000, missesCharged: false, variants: [{ when: { mode: "pages" }, unit: "page", micros: 2_000, fromMicros: 2_000 }] }),
    ).toBe("from 0.2¢");
    expect(priceWords(null)).toBeNull();
  });

  it("names units", () => {
    expect(unitLabel("results", 10)).toBe("per 10");
    expect(unitLabel("results")).toBe("per result");
    expect(unitLabel("page")).toBe("per page");
    expect(unitLabel("keyword")).toBe("per keyword");
    expect(unitLabel("call")).toBe("per call");
  });
});

describe("Lookup counts and money", () => {
  it("says how many of a category agents can use, and how many are off only when some are", () => {
    expect(usableLine({ lookupsOn: 17, available: 17 })).toBe("17 lookups");
    expect(usableLine({ lookupsOn: 1, available: 1 })).toBe("1 lookup");
    expect(usableLine({ lookupsOn: 16, available: 17 })).toBe("16 of 17 on");
    expect(usableLine({ lookupsOn: 0, available: 17 })).toBe("0 of 17 on");
  });

  it("counts the kinds of lookups and their uses in two words", () => {
    expect(lookupsCount(58)).toBe("58 lookups");
    expect(callsCount(3461)).toBe("3,461 calls");
    expect(callsCount(1)).toBe("1 call");
    expect(moneyLabel(731.0022)).toBe("$7.31");
    expect(capLabel(5000)).toBe("$50");
    expect(capLabel(1250)).toBe("$12.50");
    expect(usageLine(18, 7.1)).toBe("18 calls · $0.07");
    // A folder that used none says nothing, not "0".
    expect(usageLine(0, 0)).toBeNull();
  });

  it("says which team folders use a category", () => {
    const folder = (name: string, on: boolean) => ({ name, on });
    expect(foldersLine([folder("Marketing", true), folder("Studio", true)])).toBe("Used by everyone");
    expect(foldersLine([folder("Marketing", true), folder("Studio", false)])).toBe("Used by Marketing");
    expect(foldersLine([folder("Marketing", true), folder("Studio", true), folder("Sales", false)])).toBe("Used by 2 of 3 folders");
    expect(foldersLine([folder("Marketing", false), folder("Studio", false)])).toBe("Used by nobody");
  });

  it("says the day the cap starts over, wherever the reader is", () => {
    expect(resetDay("2027-01-01T00:00:00.000Z")).toBe("January 1");
    expect(resetDay("soon")).toBe("the 1st");
  });

  it("says who turned a category off, and when", () => {
    expect(offLine({ offBy: { userId: "u", name: "Alex Morgan" }, offAt: "2026-12-10T15:20:00.000Z" })).toBe("Off · by Alex, Dec 10");
    expect(offLine({ offBy: null, offAt: null })).toBe("Off");
  });

  it("says of which app an answering account is, whose, and who added it", () => {
    expect(answererLine(HOOTSUITE)).toBe("Hootsuite · shared account, added by Dana");
    expect(answererLine({ providerName: "Gmail", owner: { kind: "person", userId: DANA.userId, name: DANA.name }, createdBy: null })).toBe("Gmail · Dana's account");
  });

  it("names an answering account by its own name, its handle second", () => {
    expect(answererName(HUBSPOT)).toBe("Acme sales · acme.example");
    expect(answererName({ name: "Acme", handle: "acme" })).toBe("Acme");
    expect(answererName({ name: "Acme" })).toBe("Acme");
  });
});
