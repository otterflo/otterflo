import { describe, expect, it } from "vitest";
import { answererLine, answererName, capLabel, categoryLine, centsLabel, lookupsCount, moneyLabel, offLine, onLine, priceLines, unitLabel, usageLine } from "../format";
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

  it("names units", () => {
    expect(unitLabel("results", 10)).toBe("per 10");
    expect(unitLabel("results")).toBe("per result");
    expect(unitLabel("page")).toBe("per page");
    expect(unitLabel("keyword")).toBe("per keyword");
    expect(unitLabel("call")).toBe("per call");
  });
});

describe("Lookup counts and money", () => {
  it("writes P9's lines", () => {
    expect(categoryLine({ lookups: 10, fromMicros: 1_000 })).toBe("10 lookups · from 0.1¢");
    expect(categoryLine({ lookups: 1, fromMicros: null })).toBe("1 lookup");
    expect(onLine(9, 10)).toBe("9 of 10 on");
    expect(lookupsCount(3461)).toBe("3,461 lookups");
    expect(moneyLabel(731.0022)).toBe("$7.31");
    expect(capLabel(5000)).toBe("$50");
    expect(capLabel(1250)).toBe("$12.50");
    expect(usageLine(18, 7.1)).toBe("18 · $0.07");
  });

  it("says who turned a category off, and when", () => {
    expect(offLine({ offBy: { userId: "u", name: "Alex Morgan" }, offAt: "2026-12-10T15:20:00.000Z" })).toBe("Off · by Alex, Dec 10");
    expect(offLine({ offBy: null, offAt: null })).toBe("Off");
  });

  it("describes an answerer as P11 does", () => {
    expect(answererLine(HOOTSUITE)).toBe("Hootsuite · shared account, added by Dana");
    expect(answererLine({ providerName: "Gmail", owner: { kind: "person", userId: DANA.userId, name: DANA.name }, createdBy: null })).toBe("Gmail · Dana's account");
  });

  it("names an answering account by its own name, its handle second", () => {
    expect(answererName(HUBSPOT)).toBe("Acme sales · acme.example");
    expect(answererName({ name: "Acme", handle: "acme" })).toBe("Acme");
    expect(answererName({ name: "Acme" })).toBe("Acme");
  });
});
